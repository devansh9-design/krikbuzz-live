// Keeps the last balls and their commentary. Like feed.ts, it doesn't use React, so the tests
// run exactly this code against a real server.

import type { Ball, CommentaryEvent } from '../shared/types.js';
import { getBallsAfter } from './api.js';

/** 75 s of play. A line that needs a second request can arrive about 70 s after its ball. */
export const SHOWN_BALLS = 30;
/** The server shows a fallback after 45 s, so a line that isn't here by now was missed. */
const MISSING_AFTER_MS = 55_000;
const RELOAD_GAP_MS = 60_000;
/** Every open page misses the same line, so they don't all ask at the same moment. */
const SPREAD_MS = 5_000;

export interface CommentaryFeedOptions {
  origin: string;
  matchId: string;
  /** The last 30 balls, newest first. A ball without a line yet has `commentary: null`. */
  onChange(balls: Ball[]): void;
  missingAfterMs?: number;
  reloadGapMs?: number;
  spreadMs?: number;
}

export interface CommentaryFeed {
  /** Adds balls in order. `isStart` is true when they replace everything shown before. */
  add(balls: readonly Ball[], isStart: boolean): void;
  update(event: CommentaryEvent): void;
  /** Call it when the connection is back: lines sent meanwhile are not sent again. */
  reload(): void;
  stop(): void;
}

type Line = Pick<Ball, 'commentary' | 'commentarySource'>;

/**
 * The ball with that line, or the same ball if nothing changes. An AI line is final. A fallback
 * gives way to one, but never the other way round.
 */
export function withLine(ball: Ball, { commentary, commentarySource }: Line): Ball {
  if (commentary === null || ball.commentarySource === 'ai') return ball;
  if (ball.commentary === commentary && ball.commentarySource === commentarySource) return ball;
  return { ...ball, commentary, commentarySource };
}

export function startCommentary(options: CommentaryFeedOptions): CommentaryFeed {
  const { origin, matchId, onChange, missingAfterMs = MISSING_AFTER_MS, reloadGapMs = RELOAD_GAP_MS, spreadMs = SPREAD_MS } = options;
  /** Oldest first. */
  let shown: { ball: Ball; receivedAt: number }[] = [];
  let lastReloadAt = -Infinity;
  let isWanted = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  function show(): void {
    if (!stopped) onChange(shown.map(({ ball }) => ball).reverse());
  }

  function setLine(seq: number, line: Line): boolean {
    const found = shown.find(({ ball }) => ball.seq === seq);
    if (!found) return false;
    const before = found.ball;
    found.ball = withLine(before, line);
    return found.ball !== before;
  }

  /** Sets one timer for the next reload that is needed, if any. */
  function plan(): void {
    clearTimeout(timer);
    if (stopped) return;
    const missing = shown.filter(({ ball }) => ball.commentary === null).map(({ receivedAt }) => receivedAt + missingAfterMs);
    if (!isWanted && missing.length === 0) return;
    const due = isWanted ? Date.now() : Math.min(...missing) + Math.random() * spreadMs;
    timer = setTimeout(() => void load(), Math.max(0, Math.max(due, lastReloadAt + reloadGapMs) - Date.now()));
  }

  async function load(): Promise<void> {
    isWanted = false;
    lastReloadAt = Date.now();
    const oldest = shown[0]?.ball.seq;
    if (oldest !== undefined) {
      try {
        const balls = await getBallsAfter(origin, matchId, oldest - 1, SHOWN_BALLS);
        if (balls.map((ball) => setLine(ball.seq, ball)).includes(true)) show();
      } catch {
        // The next one is at least a minute away. Until then the descriptions are shown.
        isWanted = true;
      }
    }
    plan();
  }

  return {
    add(balls, isStart) {
      if (isStart) shown = [];
      const receivedAt = Date.now();
      shown = [...shown, ...balls.map((ball) => ({ ball, receivedAt }))].slice(-SHOWN_BALLS);
      show();
      plan();
    },
    update(event) {
      if (!setLine(event.seq, event)) return;
      show();
      plan();
    },
    reload() {
      isWanted = true;
      plan();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
