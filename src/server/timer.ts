import type { Ball } from '../shared/types.js';
import type { LastBall, MatchStore } from './store.js';
import { stopwatch, type BallTiming } from './timing.js';
import { backoff, sleep } from './wait.js';

const CATCH_UP_BLOCK = 500;

export interface TimerOptions {
  store: MatchStore;
  intervalMs: number;
  /** Called with every committed ball, in order, including those another server bowled. */
  publish(ball: Ball): Promise<number> | void;
  onError(error: unknown, message: string): void;
  /** Called for each ball this server bowls. */
  onTiming?(timing: BallTiming): void;
}

export interface Timer {
  /** Finishes the current ball, if there is one. */
  stop(): Promise<void>;
}

/** Bowls each ball `intervalMs` after the stored time of the last one. */
export function startTimer({ store, intervalMs, publish, onError, onTiming }: TimerOptions): Timer {
  const stopping = new AbortController();
  const { signal } = stopping;

  /** The last ball this server has published, or found when it started. */
  let last: LastBall | null = null;

  function release(ball: Ball): Promise<number> | void {
    last = { seq: ball.seq, emittedAt: new Date(ball.emittedAt) };
    return publish(ball);
  }

  async function step(): Promise<void> {
    last ??= await store.getLast();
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
    if (ball !== 'stale') {
      const sent = release(ball);
      mark('broadcast');
      void sent?.then((clients) => {
        mark('flush');
        onTiming?.({ seq: ball.seq, clients, late, steps });
      });
      return;
    }
    // Another server bowled. A failure part way is safe, because `last` moves with each ball.
    const before = last.seq;
    for (;;) {
      const missed = await store.getBalls(last.seq, CATCH_UP_BLOCK);
      for (const ball of missed) void release(ball);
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
    stop() {
      stopping.abort();
      return finished;
    },
  };
}
