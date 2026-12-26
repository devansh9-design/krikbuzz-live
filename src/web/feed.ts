// Keeps the current match up to date: opening, live balls and reconnecting (SPEC 3.5 and 3.6).
// It doesn't use React, so the tests run exactly this code against a real server.

import { addBall, newScoreboard, scoreFields, type Scoreboard } from '../shared/scoreboard.js';
import { BALLS_PER_OVER } from '../shared/rules.js';
import type { Ball, ChatEvent, ChatMessage, CommentaryEvent, Match, OverResult } from '../shared/types.js';
import { getBallsAfter, getMatch, messageOf } from './api.js';

export const RETRY_DELAYS_MS = [1000, 2000, 5000, 10_000];

export interface FeedView {
  /** Details from the server, with the score worked out from the balls. */
  match: Match;
  /** The latest ball. Just after a match ends, this is that match's last ball. */
  latest: Ball | null;
  /** The balls of the latest ball's over, oldest first. */
  over: Ball[];
  /** Every ball of the match on screen so far, oldest first. */
  balls: readonly Ball[];
}

export interface FeedState {
  view: FeedView | null;
  /** Null until the first connection. */
  connection: 'live' | 'reconnecting' | null;
  error: string | null;
}

export interface FeedOptions {
  /** Such as http://localhost:3000. */
  origin: string;
  onChange(state: FeedState): void;
  /** The page has just caught up with the match, or connected again after a break. */
  onConnected?(): void;
  /**
   * An over has ended. It can be called twice for one over: for its last ball and for its
   * result, because a page that is still catching up is sent only the ball.
   */
  onOverEnd?(): void;
  /**
   * A connection has just opened, the first one included. Every chat message saved from now on
   * will arrive in onChat, so the chat must be loaded after this, not before.
   */
  onOpen?(): void;
  onChat?(message: ChatMessage): void;
  /**
   * Every ball once, in order: first those of the current match, with `isStart`, then each live
   * one. If the page has to start again, `isStart` is true again.
   */
  onBalls?(balls: Ball[], isStart: boolean): void;
  /** A line for a ball that may be older than those this page has. */
  onCommentary?(event: CommentaryEvent): void;
  retryDelaysMs?: readonly number[];
}

export interface Feed {
  /** After an error, tries again now instead of waiting. */
  retry(): void;
  /**
   * What the device says about its connection. Without this, a phone that has lost it can go on
   * showing "Live" for minutes, because nothing closes the socket.
   */
  setOnline(isOnline: boolean): void;
  stop(): void;
}

export function startFeed(options: FeedOptions): Feed {
  const { origin, onChange, onConnected, onOverEnd, onOpen, onChat, onBalls, onCommentary, retryDelaysMs = RETRY_DELAYS_MS } = options;

  let state: FeedState = { view: null, connection: null, error: null };
  let match: Match | null = null;
  let board: Scoreboard = newScoreboard();
  let latest: Ball | null = null;
  let over: Ball[] = [];
  let matchBalls: readonly Ball[] = [];

  /** The last good seq: every ball up to here has been counted. */
  let lastSeq = 0;
  /** A ball that didn't follow lastSeq. If the server sends it again, the jump is real. */
  let refusedSeq: number | null = null;
  /** After a match's last ball: the balls of the next match, until its details arrive. */
  let next: { startSeq: number; balls: Ball[] } | null = null;

  let socket: WebSocket | null = null;
  let failures = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Between two attempts to connect. */
  let isWaiting = false;
  /** The load that failed and is waiting to be repeated. */
  let failedLoad: (() => void) | null = null;
  let detailsTimer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let wasLost = false;

  function show(change: Partial<FeedState> = {}): void {
    if (stopped) return;
    const view = match && {
      match: { ...match, ...scoreFields(board), battingTeam: battingTeam(match), lastSeq },
      latest,
      over,
      balls: matchBalls,
    };
    state = { ...state, ...change, view };
    onChange(state);
  }

  /** The team in the current innings, which may not have had a ball yet. */
  function battingTeam(details: Match): string | null {
    const inThisMatch = latest !== null && latest.seq >= details.matchStartSeq;
    if (!inThisMatch) return details.battingTeam;
    if (latest!.innings === board.innings) return latest!.battingTeam;
    return latest!.battingTeam === details.team1 ? details.team2 : details.team1;
  }

  const delay = (failed: number) => retryDelaysMs[Math.min(failed, retryDelaysMs.length - 1)]!;

  /** Starts a match from its details and any balls it already has. */
  function begin(details: Match, balls: Ball[]): void {
    match = details;
    board = newScoreboard();
    over = [];
    matchBalls = [];
    next = null;
    balls.forEach(count);
  }

  function count(ball: Ball): void {
    const sameOver = latest?.over === ball.over && latest.innings === ball.innings;
    board = addBall(board, ball);
    over = sameOver && over.length > 0 ? [...over, ball] : [ball];
    matchBalls = [...matchBalls, ball];
    latest = ball;
  }

  async function open(): Promise<void> {
    clearTimeout(timer);
    failedLoad = null;
    try {
      let details: Match;
      let balls: Ball[];
      do {
        details = await getMatch(origin);
        balls = await getBallsAfter(origin, details.id, details.matchStartSeq - 1);
        // If that match has just ended, open the next one instead.
      } while (!stopped && balls.some((ball) => ball.result));
      if (stopped) return;
      begin(details, balls);
      lastSeq = balls.at(-1)?.seq ?? details.matchStartSeq - 1;
      refusedSeq = null;
      failures = 0;
      show({ error: null });
      onBalls?.(balls, true);
      // Every over that ends from here on is noticed in receive().
      onConnected?.();
      connect();
    } catch (error) {
      if (stopped) return;
      show({ error: `${messageOf(error)} Trying again…` });
      failedLoad = () => void open();
      timer = setTimeout(open, delay(failures++));
    }
  }

  function connect(): void {
    clearTimeout(timer);
    isWaiting = false;
    const url = new URL('/ws', origin);
    url.protocol = url.protocol.replace('http', 'ws');
    url.searchParams.set('matchId', match!.id);
    url.searchParams.set('since', String(lastSeq));
    const current = new WebSocket(url);
    socket = current;
    current.onopen = () => {
      if (socket !== current) return;
      show({ connection: 'live' });
      if (wasLost) onConnected?.();
      wasLost = false;
      onOpen?.();
    };
    current.onmessage = (event) => {
      if (socket !== current) return;
      const message = JSON.parse(event.data as string) as Ball | OverResult | ChatEvent | CommentaryEvent;
      if (message.type === 'ball') receive(message);
      // The others have no seq, so they never affect which ball comes next.
      else if (message.type === 'over_result') onOverEnd?.();
      else if (message.type === 'chat') onChat?.(message.message);
      else if (message.type === 'commentary') onCommentary?.(message);
    };
    // Also follows every failed attempt.
    current.onclose = () => {
      if (socket === current) reconnect();
    };
  }

  function reconnect(): void {
    const old = socket;
    socket = null;
    old?.close();
    wasLost = true;
    show({ connection: 'reconnecting' });
    isWaiting = true;
    timer = setTimeout(connect, delay(failures++));
  }

  function receive(ball: Ball): void {
    if (ball.seq !== lastSeq + 1) {
      if (ball.seq <= lastSeq || ball.seq !== refusedSeq) {
        refusedSeq = ball.seq;
        return reconnect();
      }
      // The server confirmed the jump, which can only follow a database restore. That starts
      // a new match, so everything is loaded again.
      const old = socket;
      socket = null;
      old?.close();
      void open();
      return;
    }
    refusedSeq = null;
    failures = 0;
    lastSeq = ball.seq;
    onBalls?.([ball], false);

    if (next) next.balls.push(ball);
    else count(ball);
    const isSixth = ball.legalBall && ball.ball === BALLS_PER_OVER;
    // Between matches the score isn't known yet, so any wicket might end the innings.
    const endsInnings = ball.result !== null || (next ? ball.wicket : board.innings !== ball.innings);
    if (isSixth || endsInnings) onOverEnd?.();
    if (ball.result) {
      if (next) {
        // Two matches ended before the details of the second arrived. Show the newer result.
        latest = ball;
        over = [ball];
      }
      next = { startSeq: ball.seq + 1, balls: [] };
      void loadNextMatch();
    }
    show();
  }

  /** The final score and result stay on screen until the new match's details arrive. */
  async function loadNextMatch(failed = 0): Promise<void> {
    clearTimeout(detailsTimer);
    failedLoad = null;
    const wanted = next?.startSeq;
    try {
      const details = await getMatch(origin);
      // If a later match is already on, the balls on their way include another result, and
      // that one loads its details.
      if (stopped || next?.startSeq !== details.matchStartSeq) return;
      begin(details, next.balls);
      show({ error: null });
    } catch (error) {
      if (stopped || next?.startSeq !== wanted) return;
      show({ error: `${messageOf(error)} Trying again…` });
      failedLoad = () => void loadNextMatch(failed + 1);
      detailsTimer = setTimeout(failedLoad, delay(failed));
    }
  }

  void open();

  return {
    retry() {
      failedLoad?.();
    },
    setOnline(isOnline) {
      if (stopped) return;
      // If the device is wrong, the next attempt connects as usual.
      if (!isOnline) {
        if (socket) reconnect();
      } else if (isWaiting) connect();
      else failedLoad?.();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(detailsTimer);
      const old = socket;
      socket = null;
      old?.close();
    },
  };
}
