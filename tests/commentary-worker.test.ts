// The commentary worker on a real PostgreSQL, with a stand-in for Gemini. Never calls Google.

import type pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAiQuota, quotaDay } from '../src/server/ai-quota.js';
import { createAi } from '../src/server/ai.js';
import { checkLine } from '../src/server/commentary-check.js';
import { fallbackLine } from '../src/server/commentary-fallback.js';
import { openCommentaryStore, type BallKey, type CommentaryStore } from '../src/server/commentary-store.js';
import { startCommentaryWorker, usageLimits, type UsageLimits, type Worker, type WorkerOptions } from '../src/server/commentary-worker.js';
import { createLimit } from '../src/server/limit.js';
import { openStore, type MatchStore } from '../src/server/store.js';
import type { Ball, CommentaryEvent } from '../src/shared/types.js';
import { answer, commentator, startFakeGemini, type FakeGemini } from './fake-gemini.js';
import { bowlNext, newTestPool, pause, range, until, wipe } from './helpers.js';

const pool = newTestPool();
const otherPool = newTestPool();
let gemini: FakeGemini;
let store: MatchStore;
const workers = new Set<Worker>();
const PLENTY: UsageLimits = { retry: 1000, scheduled: 1000, watched: 1000 };
const NEVER = 60 * 60 * 1000;

beforeAll(async () => {
  gemini = await startFakeGemini();
});
beforeEach(async () => {
  await wipe(pool);
  store = await openStore(pool);
  gemini.requests.length = 0;
  gemini.respond = commentator();
});
afterEach(async () => {
  await Promise.all([...workers].map((worker) => worker.stop()));
  workers.clear();
});
afterAll(async () => {
  await gemini.stop();
  await Promise.all([pool.end(), otherPool.end()]);
});

interface Setup {
  db?: pg.Pool;
  limits?: UsageLimits;
  settings?: Partial<WorkerOptions['settings']>;
  times?: WorkerOptions['times'];
  change?(store: CommentaryStore): CommentaryStore;
  hasKey?: boolean;
}

/** By default it does nothing by itself: a test makes one of the gaps short. */
function start({ db = pool, limits = PLENTY, settings, times, change = (same) => same, hasKey = true }: Setup = {}) {
  const sent: CommentaryEvent[] = [];
  const errors: unknown[] = [];
  const givenUp: (BallKey & { reason: string })[] = [];
  const worker = startCommentaryWorker({
    store: change(openCommentaryStore(db, createLimit())),
    gemini: hasKey
      ? { ai: createAi({ settings: gemini.settings(), quota: createAiQuota({ rpm: 1e6, tpm: 1e9, rpd: 1e6 }), baseUrl: gemini.baseUrl }), limits }
      : null,
    settings: { maxBatch: 500, timeoutMs: 5000, watchedGapMs: NEVER, idleGapMs: NEVER, ...settings },
    times: { fallbackAfterMs: NEVER, fallbackCheckMs: 20, firstPauseMs: 30, fullMinuteMs: 30, ...times },
    publish: (_match, lines) => void sent.push(...lines),
    onError: (error) => errors.push(error),
    onGivenUp: (ball, reason) => givenUp.push({ ...ball, reason }),
  });
  workers.add(worker);
  return {
    worker, sent, errors, givenUp,
    stop() {
      workers.delete(worker);
      return worker.stop();
    },
  };
}

const bowl = async (count: number) => {
  for (let n = 0; n < count; n++) await bowlNext(store);
};
const rows = async () =>
  (await pool.query('SELECT seq::integer, commentary, commentary_source AS source, commentary_attempts AS rejections, commentary_retry_at AS reserved FROM balls ORDER BY seq')).rows;
const countAi = async () => (await rows()).filter((row) => row.source === 'ai').length;
const allAi = async (count: number) => {
  const deadline = Date.now() + 20_000;
  while ((await countAi()) < count) {
    if (Date.now() > deadline) throw new Error(`Only ${await countAi()} of ${count} balls have an AI line`);
    await pause(10);
  }
};
/** Every stored line is true of its own ball. */
async function expectTrueLines() {
  const keys = (await rows()).map((row) => ({ matchId: 'demo' as const, seq: row.seq }));
  const { balls } = await openCommentaryStore(pool, createLimit()).read(keys);
  const lines = new Map((await rows()).map((row) => [row.seq, row.commentary]));
  for (const { seq, facts } of balls) if (lines.get(seq)) expect(checkLine(lines.get(seq), facts), lines.get(seq)).toBeNull();
}
/** How many balls each request had. */
const sizes = () => gemini.requests.map(({ message }) => message.split('\n').length);
const usage = async () =>
  Object.fromEntries((await pool.query('SELECT part, requests FROM ai_usage')).rows.map((row) => [row.part, row.requests]));

describe('every ball gets exactly one AI line', () => {
  it('when nobody is watching, across matches', async () => {
    await bowl(520);
    const { sent } = start({ settings: { idleGapMs: 50 } });
    await allAi(520);
    await expectTrueLines();
    expect(sent.map(({ seq }) => seq).sort((a, b) => a - b)).toEqual(range(1, 520));
    // Newest first, and what is left over follows.
    expect(sizes()).toEqual([500, 20]);
    expect(sent[0]!.seq).toBe(21);
  });

  it('while someone is watching, for the current match and the last balls of the one before', async () => {
    let ball = await bowlNext(store);
    while (!ball.result) ball = await bowlNext(store);
    await pool.query(`UPDATE balls SET emitted_at = emitted_at - interval '10 minutes' WHERE seq <= $1`, [ball.seq - 5]);
    await bowl(12);
    const { worker, sent } = start({ settings: { watchedGapMs: 50 } });
    await pause(150);
    expect(gemini.requests).toHaveLength(0);
    worker.watching('demo', 1);
    await until(() => sent.length >= 17, 'the lines');
    await bowl(6);
    await until(() => sent.length >= 23, 'later lines');
    await pause(150);
    expect(sent.map(({ seq }) => seq)).toEqual(range(ball.seq - 4, ball.seq + 18));
    await expectTrueLines();
  });

  it('when the server stops during a call, and gives the balls back at once', async () => {
    await bowl(30);
    gemini.respond = commentator(undefined, { delayMs: 3000 });
    const first = start({ settings: { idleGapMs: 20 } });
    await until(() => gemini.requests.length === 1, 'the call');
    const started = Date.now();
    await first.stop();
    expect(Date.now() - started).toBeLessThan(1000);
    expect((await rows()).filter((row) => row.reserved)).toEqual([]);
    gemini.respond = commentator();
    const second = start({ settings: { idleGapMs: 20 } });
    await allAi(30);
    expect(second.sent).toHaveLength(30);
    expect(first.sent).toHaveLength(0);
  });

  it('when a server dies after reserving balls, once the reservation has ended', async () => {
    await bowl(10);
    expect(await openCommentaryStore(otherPool, createLimit()).reserve(500, 400)).toHaveLength(10);
    const { sent } = start({ settings: { idleGapMs: 40 } });
    await pause(200);
    expect(sent).toHaveLength(0);
    await allAi(10);
    expect(sent).toHaveLength(10);
  });

  it('when saving fails after a good answer', async () => {
    await bowl(10);
    let left = 1;
    const { sent, errors } = start({
      settings: { idleGapMs: 40 },
      change: (same) => ({
        ...same,
        saveAi(lines) {
          if (left-- > 0) throw new Error('connection lost');
          return same.saveAi(lines);
        },
      }),
    });
    await allAi(10);
    expect(errors).toHaveLength(1);
    expect(sent).toHaveLength(10);
    expect(gemini.requests).toHaveLength(2);
  });

  it('with two workers at once, which never take the same ball', async () => {
    await bowl(400);
    gemini.respond = commentator(undefined, { delayMs: 20 });
    const settings = { maxBatch: 40, idleGapMs: 30, watchedGapMs: 30 };
    const both = [start({ settings }), start({ settings, db: otherPool })];
    for (const { worker } of both) worker.watching('demo', 1);
    for (let n = 0; n < 60; n++) {
      await bowlNext(store);
      await pause(5);
    }
    await allAi(460);
    const seqs = both.flatMap(({ sent }) => sent.map(({ seq }) => seq));
    expect(seqs.sort((a, b) => a - b)).toEqual(range(1, 460));
    expect(both.every(({ sent }) => sent.length > 0)).toBe(true);
    expect(sizes().reduce((sum, size) => sum + size, 0)).toBe(460);
    expect(both.flatMap(({ errors }) => errors)).toEqual([]);
  });

  it('keeps the first line when two answers come for one ball', async () => {
    await bowl(1);
    const queue = openCommentaryStore(pool, createLimit());
    const line = (text: string) => [{ matchId: 'demo' as const, seq: 1, line: text }];
    expect(await queue.saveAi(line('one'))).toHaveLength(1);
    expect(await queue.saveAi(line('two'))).toEqual([]);
    expect(await queue.saveFallback(line('three'))).toEqual([]);
    expect(await queue.reject([{ matchId: 'demo', seq: 1 }])).toEqual([]);
    expect((await rows())[0]).toMatchObject({ commentary: 'one', source: 'ai', rejections: 0 });
  });
});

describe('rejected lines', () => {
  /** Spoils the line of the ball bowled in this over and at this place. */
  const spoil = (over: number, ball: number, how: 'wrong' | 'missing') =>
    commentator((lines, table) => {
      const index = table.split('\n').findIndex((row) => row.split('|').slice(1, 3).join() === `${over},${ball}`);
      if (index < 0) return lines;
      if (how === 'missing') return lines.filter((_, at) => at !== index);
      return lines.map((line, at) => (at === index ? `${line.split('|')[0]}|What a magnificent moment` : line));
    });

  it.each(['wrong', 'missing'] as const)('a ball whose line is always %s is tried 5 times, keeps its fallback and blocks nothing', async (how) => {
    await bowl(20);
    const [bad] = (await store.getBalls(9, 1));
    gemini.respond = spoil(bad!.over, bad!.ball, how);
    // A wide shares its number with the next ball, so take the first of them.
    const { sent, givenUp } = start({ settings: { idleGapMs: 30 } });
    await until(() => givenUp.length === 1, 'giving up');
    expect(sizes()).toEqual([20, 1, 1, 1, 1]);
    await bowl(5);
    await allAi(24);
    await pause(150);
    const stored = await rows();
    const { seq } = givenUp[0]!;
    expect(stored.filter((row) => row.source !== 'ai').map((row) => row.seq)).toEqual([seq]);
    expect(stored[seq - 1]).toMatchObject({ source: 'fallback', rejections: 5 });
    expect(sent.filter((event) => event.seq === seq)).toEqual([
      { type: 'commentary', seq, commentary: stored[seq - 1].commentary, commentarySource: 'fallback' },
    ]);
    await expectTrueLines();
  });

  it('replaces a fallback once Gemini gets it right, and never the other way round', async () => {
    await bowl(8);
    gemini.respond = commentator((lines) => lines.map((line) => `${line.split('|')[0]}|Boring`));
    const { sent } = start({ settings: { idleGapMs: 60 } });
    await until(() => sent.length === 8, 'fallbacks after two rejections');
    expect(sent.every(({ commentarySource }) => commentarySource === 'fallback')).toBe(true);
    gemini.respond = commentator();
    await allAi(8);
    await until(() => sent.length === 16, 'the AI lines');
    expect(sent.slice(8).every(({ commentarySource }) => commentarySource === 'ai')).toBe(true);
  });

  it('rejects a line that another ball of the match already has', async () => {
    await bowl(1);
    const { worker, sent } = start({ settings: { watchedGapMs: 30 } });
    worker.watching('demo', 1);
    await until(() => sent.length === 1, 'the first line');
    await pool.query(`UPDATE balls SET commentary = 'No run' WHERE seq = 1`);
    gemini.respond = commentator((lines) => lines.map((line) => `${line.split('|')[0]}|No run`));
    let ball = await bowlNext(store);
    while (ball.runs !== 0 || ball.wicket) ball = await bowlNext(store);
    await until(() => sent.some(({ seq, commentarySource }) => seq === ball.seq && commentarySource === 'fallback'), 'a fallback');
    expect(await countAi()).toBe(1);
  });

  it('rejects a line that another request, answered meanwhile, has already given', async () => {
    // Two balls with no run, each asked about by its own loop at the same time.
    let ball = await bowlNext(store);
    while (ball.runs !== 0 || ball.wicket) ball = await bowlNext(store);
    const first = ball.seq;
    do ball = await bowlNext(store); while (ball.runs !== 0 || ball.wicket);
    await pool.query(`UPDATE balls SET commentary = 'x', commentary_source = 'ai' WHERE seq NOT IN ($1, $2)`, [first, ball.seq]);
    gemini.respond = commentator((lines) => lines.map((line) => `${line.split('|')[0]}|No run`), { delayMs: 200 });
    const { worker, sent } = start({ settings: { maxBatch: 1, idleGapMs: 20 } });
    worker.watching('demo', 1);
    await until(() => gemini.requests.length >= 2, 'both requests');
    expect(sent).toHaveLength(0);
    await until(() => sent.length >= 2, 'a line and a fallback');
    expect(sent.map(({ commentarySource }) => commentarySource).sort()).toEqual(['ai', 'fallback']);
  });

  it('does not let the queue grow when 5% of lines are rejected', async () => {
    // One tenth of the real sizes: 48 new balls a run, batches of 50, and 50 retries for 72 runs.
    let line = 0;
    gemini.respond = commentator((lines) => lines.map((text) => (++line % 20 === 0 ? `${text.split('|')[0]}|Boring` : text)));
    const RUNS = 24;
    const waitingAfter: number[] = [];
    for (let run = 0; run < RUNS; run++) {
      await bowl(48);
      // Each worker makes one scheduled run, as if the idle gap had passed, then whatever is left.
      const { stop } = start({
        settings: { maxBatch: 50, idleGapMs: 1 },
        limits: { watched: 0, scheduled: run + 1, retry: Math.floor(((run + 1) * 50) / 72) },
      });
      await pause(150);
      await stop();
      waitingAfter.push((await rows()).filter((row) => row.source !== 'ai').length);
    }
    expect(await usage()).toMatchObject({ scheduled: RUNS });
    const half = waitingAfter.slice(RUNS / 2);
    expect(Math.max(...half)).toBeLessThanOrEqual(10);
    expect(waitingAfter.at(-1)!).toBeLessThanOrEqual(10);
  }, 60_000);
});

describe('fallbacks', () => {
  it('come after the wait, only while watched, also without a key', async () => {
    await bowl(10);
    const { worker, sent } = start({ hasKey: false, times: { fallbackAfterMs: 200 } });
    await pause(300);
    expect(sent).toEqual([]);
    const from = Date.now();
    worker.watching('demo', 1);
    await until(() => sent.length === 10, 'fallbacks');
    // Counted from when the first watcher arrived, not from the older balls.
    expect(Date.now() - from).toBeGreaterThanOrEqual(195);
    expect(sent.every(({ commentarySource }) => commentarySource === 'fallback')).toBe(true);
    expect(gemini.requests).toHaveLength(0);
    await expectTrueLines();
    worker.watching('demo', 0);
    await bowl(3);
    await pause(400);
    expect(sent).toHaveLength(10);
  });

  it('are used while Gemini is slow, and replaced when it answers', async () => {
    await bowl(5);
    gemini.respond = commentator(undefined, { delayMs: 500 });
    const { worker, sent } = start({ times: { fallbackAfterMs: 100 } });
    worker.watching('demo', 1);
    await allAi(5);
    await until(() => sent.length === 10, 'both');
    expect(sent.map(({ commentarySource }) => commentarySource)).toEqual([...Array(5).fill('fallback'), ...Array(5).fill('ai')]);
  });

  it('are true of every kind of ball', async () => {
    await pool.query(`UPDATE match_cycles SET scenario = 'extras'`);
    await bowl(700);
    const keys = range(1, 700).map((seq) => ({ matchId: 'demo' as const, seq }));
    const { balls } = await openCommentaryStore(pool, createLimit()).read(keys);
    expect(balls).toHaveLength(700);
    for (const { seq, facts } of balls) {
      const line = fallbackLine(facts, seq);
      expect(checkLine(line, facts), line).toBeNull();
    }
  });
});

describe('starting to watch', () => {
  it('causes one request at once, and many joins and reconnects no more', async () => {
    await bowl(20);
    const { worker, sent } = start();
    worker.watching('demo', 1);
    await until(() => sent.length === 20, 'the join request');
    for (let n = 0; n < 50; n++) {
      await bowlNext(store);
      worker.watching('demo', n % 2);
      worker.watching('sandbox', n % 3);
      await pause(3);
    }
    await pause(200);
    expect(gemini.requests).toHaveLength(1);
  });

  it('causes another only after a minute, and only for someone who was really away', async () => {
    await bowl(3);
    const { worker, sent } = start({ times: { joinGapMs: 300, awayAfterMs: 100 } });
    const comeBackAfter = async (ms: number) => {
      worker.watching('demo', 0);
      await pause(ms);
      await bowl(1);
      worker.watching('demo', 1);
      await pause(100);
    };
    worker.watching('demo', 1);
    await until(() => sent.length === 3, 'the first');
    await comeBackAfter(150); // Away, but too soon after the last request.
    expect(gemini.requests).toHaveLength(1);
    await pause(200);
    await comeBackAfter(20); // Not away.
    expect(gemini.requests).toHaveLength(1);
    await comeBackAfter(150);
    expect(gemini.requests).toHaveLength(2);
  });

  it('causes none when no ball is waiting', async () => {
    const { worker } = start();
    worker.watching('demo', 1);
    await pause(150);
    expect(gemini.requests).toHaveLength(0);
    expect(await usage()).toEqual({});
  });
});

describe('failures', () => {
  it.each([
    ['times out', { delayMs: 400 }],
    ['is cut short', { body: answer([], { candidates: [{ finishReason: 'MAX_TOKENS' }] }) }],
    ['is refused', { body: { promptFeedback: { blockReason: 'SAFETY' } } }],
    ['is not a list', { body: answer({ lines: [] }) }],
  ])('tries again in halves when a batch %s', async (_how, reply) => {
    await bowl(80);
    const good = commentator();
    // Too much for it above 25 balls.
    gemini.respond = (table) => (table.split('\n').length > 25 ? { ...good(table), ...reply } : good(table));
    const { sent } = start({ settings: { idleGapMs: NEVER, timeoutMs: 200 }, change: (same) => ({ ...same, hasWaitedSince: async () => true }) });
    await allAi(80);
    expect(sizes().slice(0, 3)).toEqual([80, 40, 20]);
    expect(sent).toHaveLength(80);
    const used = await usage();
    expect(used.scheduled).toBe(1);
    expect(used.retry).toBe(gemini.requests.length - 1);
  });

  it('waits longer after each failure in an outage, then catches up', async () => {
    await bowl(30);
    const at: number[] = [];
    gemini.respond = () => {
      at.push(Date.now());
      return { status: 503 };
    };
    const { worker } = start({ settings: { idleGapMs: 20, watchedGapMs: 20 }, times: { firstPauseMs: 50, longestPauseMs: 300 } });
    worker.watching('demo', 1);
    await until(() => at.length >= 6, 'six tries');
    // Two loops may try together, so a gap can be close to nothing. The rest grow, up to the longest.
    const gaps = at.slice(1).map((time, n) => time - at[n]!).filter((gap) => gap > 25);
    expect(Math.max(...gaps)).toBeGreaterThan(190);
    expect((await rows()).every((row) => row.rejections === 0)).toBe(true);
    gemini.respond = commentator();
    await allAi(30);
  });

  it('counts a ball that Gemini refuses alone as rejected, and goes on', async () => {
    // A wide shares its number with the next ball. All six are legal here, so each has its own.
    let balls: Ball[] = [];
    while (balls.length < 6 || balls.some(({ legalBall }) => !legalBall)) {
      await wipe(pool);
      store = await openStore(pool);
      balls = [];
      for (let n = 0; n < 6; n++) balls.push(await bowlNext(store));
    }
    const third = balls[2]!;
    const good = commentator();
    const bad = `|${third.over}|${third.ball}|`;
    gemini.respond = (table) => (table.includes(bad) ? { body: { candidates: [{ finishReason: 'SAFETY' }] } } : good(table));
    const { givenUp } = start({ settings: { idleGapMs: 20 }, times: { firstPauseMs: 5 } });
    await until(() => givenUp.length > 0, 'giving up');
    await allAi(5);
    expect(givenUp[0]).toMatchObject({ seq: 3, reason: 'refused' });
  });
});

describe('the quota', () => {
  it('is divided as in SPEC 3.11', () => {
    expect(usageLimits(500, 1_200_000)).toEqual({ retry: 50, scheduled: 72, watched: 128 });
    // Too few for every ball: nothing is left for watching.
    expect(usageLimits(100, 1_200_000)).toEqual({ retry: 10, scheduled: 40, watched: 0 });
  });

  it('counts exactly up to the limit when servers ask together', async () => {
    const stores = [pool, otherPool].map((db) => openCommentaryStore(db, createLimit()));
    const asked = await Promise.all(range(1, 40).map((n) => stores[n % 2]!.countRequest('2026-12-26', 'retry', 7)));
    expect(asked.filter(Boolean)).toHaveLength(7);
    expect(await stores[0]!.countRequest('2026-12-27', 'retry', 7)).toBe(true);
    expect(await stores[0]!.countRequest('2026-12-26', 'watched', 0)).toBe(false);
  });

  it('stops watched requests at their limit, also after a restart and with two servers', async () => {
    const setup = { limits: { retry: 0, scheduled: 0, watched: 4 }, settings: { watchedGapMs: 20 } };
    const keepBowling = async (count: number) => {
      for (let n = 0; n < count; n++) {
        await bowlNext(store);
        await pause(25);
      }
    };
    const first = start(setup);
    first.worker.watching('demo', 1);
    await until(() => first.sent.length === 0, 'the start');
    await bowl(1);
    await until(() => first.sent.length > 0, 'a line');
    await first.stop();
    const both = [start(setup), start({ ...setup, db: otherPool })];
    for (const { worker } of both) worker.watching('demo', 1);
    await keepBowling(20);
    expect(gemini.requests).toHaveLength(4);
    expect(await usage()).toEqual({ watched: 4 });
    // Nothing is reserved for a request that can't be sent.
    expect((await rows()).filter((row) => row.reserved)).toEqual([]);

    // The scheduled runs take over.
    await Promise.all(both.map(({ stop }) => stop()));
    start({ limits: { retry: 0, scheduled: 9, watched: 4 }, settings: { idleGapMs: 20 } });
    await allAi(21);
  });

  it('uses the retry part when the scheduled one is used up, and then stops', async () => {
    await bowl(10);
    start({ limits: { retry: 2, scheduled: 1, watched: 0 }, settings: { maxBatch: 2, idleGapMs: 20 } });
    await pause(500);
    expect(await usage()).toEqual({ scheduled: 1, retry: 2 });
    expect(await countAi()).toBe(6);
  });

  it('starts again on the next Pacific day', async () => {
    await bowl(3);
    await pool.query(`INSERT INTO ai_usage VALUES ($1, 'commentary', 'scheduled', 1), ($1, 'commentary', 'retry', 1)`, [quotaDay(Date.now() - 24 * 60 * 60 * 1000)]);
    start({ limits: { retry: 1, scheduled: 1, watched: 0 }, settings: { idleGapMs: 20 } });
    await allAi(3);
  });

  it('gives the balls back when this minute is full, and spends nothing', async () => {
    await bowl(5);
    const quota = createAiQuota({ rpm: 3, tpm: 1e9, rpd: 1e6 });
    const ai = createAi({ settings: gemini.settings(), quota, baseUrl: gemini.baseUrl });
    quota.take('chat', 1);
    quota.take('chat', 1);
    const worker = startCommentaryWorker({
      store: openCommentaryStore(pool, createLimit()), gemini: { ai, limits: PLENTY },
      settings: { maxBatch: 500, timeoutMs: 1000, watchedGapMs: NEVER, idleGapMs: 20 }, times: { fullMinuteMs: 30 },
      publish: () => {}, onError: () => {},
    });
    workers.add(worker);
    await pause(300);
    expect(gemini.requests).toHaveLength(0);
    expect(await usage()).toEqual({});
    // Chat may still use the last third.
    expect(quota.take('chat', 1)).toHaveProperty('cancel');
  });
});
