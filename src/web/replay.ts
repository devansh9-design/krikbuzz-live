// Plays stored balls again (SPEC 3.6). It only reads: the live feed passes its new balls and
// lines in, and nothing here can change that feed. Like feed.ts, it doesn't use React, so the
// tests run exactly this code against a real server.

import { addBall, newScoreboard, scoreFields, type ScoreFields } from '../shared/scoreboard.js';
import type { Ball, CommentaryEvent, Match } from '../shared/types.js';
import { getBallsAfter, messageOf } from './api.js';
import { SHOWN_BALLS, withLine } from './commentary-feed.js';

export const SPEEDS = [1, 2, 5, 10] as const;
export type Speed = (typeof SPEEDS)[number];
/** At 1x, balls follow each other as they do live. */
const BALL_MS = 2500;
/** The most balls in one request. */
export const PAGE_SIZE = 300;

export type OverName = Pick<Ball, 'innings' | 'over'>;

export interface ReplayScore extends ScoreFields {
  team1: string | null;
  team2: string | null;
  battingTeam: string | null;
}

export interface ReplayState {
  /** The seq of the replayed match's first ball. */
  startSeq: number;
  loading: 'match' | 'earlier' | null;
  error: string | null;
  /** False after an error in this match's own balls: it must be loaded again first. */
  canGoEarlier: boolean;
  /** How many balls have been played, and how many there are so far. */
  position: number;
  total: number;
  /** The ball just played, or null if there is none yet. */
  ball: Ball | null;
  score: ReplayScore;
  /** The balls of that ball's over, up to it, oldest first. */
  over: Ball[];
  /** The last balls played, newest first. */
  recent: Ball[];
  /** Every over that can be jumped to. */
  overs: OverName[];
  isPlaying: boolean;
  /** It stopped by itself at the end. Stays true until the user moves on, even if balls join. */
  hasStopped: boolean;
  /** The match has its last ball, so no more will join. */
  isComplete: boolean;
  speed: Speed;
}

export interface ReplayOptions {
  origin: string;
  /** The match to start with, as the live feed knows it. */
  match: Match;
  onChange(state: ReplayState): void;
  ballMs?: number;
  pageSize?: number;
}

export interface Replay {
  /** Goes on, or starts again from the first ball if the last one has been played. */
  play(): void;
  pause(): void;
  setSpeed(speed: Speed): void;
  /** Shows the first ball of that over. Playing goes on from there; paused stays paused. */
  jumpTo(over: OverName): void;
  /** Loads the match before this one. */
  earlier(): void;
  /** Repeats the load that failed. */
  retry(): void;
  /** While its view is hidden, a replay that is playing waits, then goes on from the same ball. */
  setShown(isShown: boolean): void;
  /** Live balls, in order. */
  add(balls: readonly Ball[]): void;
  update(event: CommentaryEvent): void;
  /** Call it when the connection is back: lines sent meanwhile are not sent again. */
  reloadLines(): void;
  stop(): void;
}

export function startReplay(options: ReplayOptions): Replay {
  const { origin, match, onChange, ballMs = BALL_MS, pageSize = PAGE_SIZE } = options;

  let startSeq = match.matchStartSeq;
  /** The match's balls so far, from its first one. */
  let balls: Ball[] = [];
  let position = 0;
  let isPlaying = false;
  let hasStopped = false;
  let isShown = true;
  let speed: Speed = 1;

  let loading: ReplayState['loading'] = null;
  let error: string | null = null;
  let failed: ReplayState['loading'] = null;
  /** Live balls and lines that arrive during a load, whose response may not include them. */
  let waiting: Ball[] = [];
  let lines: CommentaryEvent[] = [];

  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  const isComplete = () => balls.at(-1)?.result != null;
  const nextSeq = () => startSeq + balls.length;

  function show(): void {
    if (stopped) return;
    const played = balls.slice(0, position);
    const ball = played.at(-1) ?? null;
    onChange({
      startSeq, loading, error, position, ball, isPlaying, hasStopped, speed,
      canGoEarlier: startSeq > 1 && loading === null && failed !== 'match',
      total: balls.length,
      score: scoreAfter(played),
      over: played.filter(({ innings, over }) => innings === ball?.innings && over === ball.over),
      recent: played.slice(-SHOWN_BALLS).reverse(),
      overs: balls
        .filter((each, index) => each.over !== balls[index - 1]?.over || each.innings !== balls[index - 1]?.innings)
        .map(({ innings, over }) => ({ innings, over })),
      isComplete: isComplete(),
    });
  }

  function scoreAfter(played: readonly Ball[]): ReplayScore {
    const board = played.reduce(addBall, newScoreboard());
    const [first, second] = teams();
    return { ...scoreFields(board), team1: first, team2: second, battingTeam: board.innings === 1 ? first : second };
  }

  /** In batting order. An earlier match is known only by its balls, but it has both innings. */
  function teams(): [string | null, string | null] {
    const known = startSeq === match.matchStartSeq ? [match.team1, match.team2] : [];
    const first = balls[0]?.battingTeam ?? match.battingTeam;
    const second = balls.find(({ innings }) => innings === 2)?.battingTeam;
    return [first, second ?? known.find((team) => team !== first) ?? null];
  }

  /** Moves to a position, and stops if that is the end. */
  function moveTo(next: number): void {
    clearTimeout(timer);
    position = next;
    if (position === balls.length) {
      hasStopped = balls.length > 0;
      isPlaying = false;
    }
    if (isPlaying && isShown) timer = setTimeout(() => moveTo(position + 1), ballMs / speed);
    show();
  }

  /** Plays the match from its first ball. */
  function begin(): void {
    isPlaying = true;
    hasStopped = false;
    moveTo(Math.min(1, balls.length));
  }

  async function run(kind: 'match' | 'earlier', load: () => Promise<void>): Promise<void> {
    loading = kind;
    error = null;
    failed = null;
    show();
    try {
      await load();
    } catch (problem) {
      failed = kind;
      error = messageOf(problem);
    }
    loading = null;
    waiting = [];
    lines = [];
    show();
  }

  const loadMatch = () => run('match', async () => {
    let page: Ball[];
    do {
      page = await getBallsAfter(origin, match.id, nextSeq() - 1, pageSize);
      if (stopped) return;
      // The last page may go on into the next match.
      const end = page.findIndex((ball) => ball.result);
      append(end < 0 ? page : page.slice(0, end + 1));
    } while (page.length === pageSize && !isComplete());
    append(waiting);
    lines.forEach(setLine);
    if (position === 0) begin();
  });

  /** Reads backwards from this match's first ball until the end of the match before the last one. */
  const loadEarlier = () => run('earlier', async () => {
    let found: Ball[] = [];
    let since = startSeq - 1;
    let end = -1;
    while (since > 0 && end < 0) {
      const from = Math.max(0, since - pageSize);
      const page = await getBallsAfter(origin, match.id, from, since - from);
      if (stopped) return;
      found = [...page, ...found];
      since = from;
      // The newest ball found is the last one of the match that is wanted.
      end = found.slice(0, -1).map((ball) => ball.result !== null).lastIndexOf(true);
    }
    balls = found.slice(end + 1);
    startSeq = balls[0]?.seq ?? startSeq;
    lines.forEach(setLine);
    begin();
  });

  /** Adds the balls that come next in this match, and ignores all others. */
  function append(more: readonly Ball[]): void {
    for (const ball of more) if (!isComplete() && ball.seq === nextSeq()) balls.push(ball);
  }

  function setLine(line: Pick<Ball, 'seq' | 'commentary' | 'commentarySource'>): boolean {
    const index = line.seq - startSeq;
    const ball = balls[index];
    if (!ball) return false;
    balls[index] = withLine(ball, line);
    return balls[index] !== ball;
  }

  void loadMatch();

  return {
    play() {
      if (isPlaying || position === 0) return;
      if (position === balls.length) return begin();
      isPlaying = true;
      hasStopped = false;
      moveTo(position);
    },
    pause() {
      isPlaying = false;
      moveTo(position);
    },
    setSpeed(next) {
      speed = next;
      if (isPlaying) moveTo(position);
      else show();
    },
    jumpTo({ innings, over }) {
      const index = balls.findIndex((ball) => ball.innings === innings && ball.over === over);
      if (index < 0 || position === 0) return;
      hasStopped = false;
      moveTo(index + 1);
    },
    earlier() {
      if (startSeq > 1 && loading === null && failed !== 'match') void loadEarlier();
    },
    retry() {
      if (failed === 'match') void loadMatch();
      else if (failed === 'earlier') void loadEarlier();
    },
    setShown(shown) {
      if (shown === isShown) return;
      isShown = shown;
      if (isPlaying) moveTo(position);
    },
    add(more) {
      // After a failed load, the retry gets these too: every ball is saved before it is sent.
      if (failed === 'match') return;
      if (loading === 'match') {
        waiting.push(...more);
        return;
      }
      const before = balls.length;
      append(more);
      if (balls.length === before) return;
      // The first ball of a match that had none is shown at once.
      if (before === 0) begin();
      else show();
    },
    update(event) {
      if (loading) lines.push(event);
      if (setLine(event)) show();
    },
    reloadLines() {
      const missing = balls.find((ball) => ball.commentary === null);
      if (!missing) return;
      // If this fails, those balls keep their descriptions.
      getBallsAfter(origin, match.id, missing.seq - 1, pageSize).then(
        (found) => {
          if (found.map(setLine).includes(true)) show();
        },
        () => {},
      );
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
