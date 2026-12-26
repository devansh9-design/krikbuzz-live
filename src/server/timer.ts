import type { Ball, OverResult } from '../shared/types.js';
import type { LastBall, MatchStore } from './store.js';
import { stopwatch, type BallTiming } from './timing.js';
import { backoff, sleep } from './wait.js';

const CATCH_UP_BLOCK = 500;
/** With no match on, how often to check whether another server has started one. */
const IDLE_CHECK_MS = 5_000;

export interface TimerOptions {
  store: MatchStore;
  intervalMs: number;
  idleCheckMs?: number;
  /** Called with every committed ball, in order, including those another server bowled. */
  publish(ball: Ball): Promise<number> | void;
  /** Called right after the ball that ended an over, whichever server bowled it. */
  publishOver?(result: OverResult, lastSeq: number): void;
  onError(error: unknown, message: string): void;
  /** Called for each ball this server bowls. */
  onTiming?(timing: BallTiming): void;
}

export interface Timer {
  /** Call it when a match has been started, so that its first ball doesn't wait. */
  wake(): void;
  /** Finishes the current ball, if there is one. */
  stop(): Promise<void>;
}

/** Bowls each ball `intervalMs` after the stored time of the last one. */
export function startTimer(options: TimerOptions): Timer {
  const { store, intervalMs, idleCheckMs = IDLE_CHECK_MS, publish, publishOver, onError, onTiming } = options;
  const stopping = new AbortController();
  const { signal } = stopping;
  /** Replaced after each wait. Waking the timer early makes the next wait end at once. */
  let idle = new AbortController();

  /** The last ball this server has published, or found when it started. */
  let last: LastBall | null = null;

  function release(ball: Ball): Promise<number> | void {
    last = { seq: ball.seq, emittedAt: new Date(ball.emittedAt) };
    return publish(ball);
  }

  /** A failure must not hold up play. The next over's end tries again. */
  async function settle(): Promise<void> {
    try {
      await store.settle();
    } catch (error) {
      onError(error, 'Could not settle older predictions; trying again after the next over');
    }
  }

  /** Sends the over's result if this ball ended it, and settles any older predictions. */
  async function finishOver(ball: Ball, bowledHere: boolean): Promise<void> {
    let result: OverResult | null = null;
    try {
      result = await store.overEndedBy(ball);
    } catch (error) {
      onError(error, "Could not read an over's result");
    }
    if (!result) return;
    // This server scored the over with its last ball. Another one may not have.
    if (bowledHere) publishOver?.(result, ball.seq);
    await settle();
    if (!bowledHere) publishOver?.(result, ball.seq);
  }

  async function step(): Promise<void> {
    if (!last) {
      const found = await store.getLast();
      // Any over that ends after `found` is settled when its last ball is noticed.
      await settle();
      last = found;
    }
    // Overdue after downtime, or never bowled: now. The upper limit guards against a stored
    // time in the future, which another server's clock could cause.
    const due = last.emittedAt ? last.emittedAt.getTime() + intervalMs - Date.now() : 0;
    const wait = Math.min(intervalMs, Math.max(0, due));
    const startAt = performance.now() + wait;
    await sleep(wait, signal);
    if (signal.aborted) return;

    const late = performance.now() - startAt;
    const { steps, mark } = stopwatch();
    const ball = await store.bowl(last.seq, mark);
    if (ball === 'idle') {
      await sleep(idleCheckMs, AbortSignal.any([signal, idle.signal]));
      idle = new AbortController();
      return;
    }
    if (ball !== 'stale') {
      const sent = release(ball);
      mark('broadcast');
      void sent?.then((clients) => {
        mark('flush');
        onTiming?.({ seq: ball.seq, clients, late, steps });
      });
      await finishOver(ball, true);
      return;
    }
    // Another server bowled. A failure part way is safe, because `last` moves with each ball.
    const before = last.seq;
    for (;;) {
      const missed = await store.getBalls(last.seq, CATCH_UP_BLOCK);
      for (const ball of missed) {
        void release(ball);
        await finishOver(ball, false);
      }
      if (missed.length < CATCH_UP_BLOCK) break;
    }
    // No newer ball, so last_seq itself was changed, as after a database restore.
    if (last.seq === before) last = null;
  }

  async function run(): Promise<void> {
    let failures = 0;
    while (!signal.aborted) {
      try {
        await step();
        failures = 0;
      } catch (error) {
        // The ball may or may not have been saved. If it was, the next try reports "stale".
        onError(error, 'Could not bowl the next ball; trying again');
        await sleep(backoff(failures++), signal);
      }
    }
  }

  const finished = run();
  return {
    wake: () => idle.abort(),
    stop() {
      stopping.abort();
      return finished;
    },
  };
}
