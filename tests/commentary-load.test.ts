// Ball timing must be the same whatever Gemini does.

import { afterAll, expect, it } from 'vitest';
import { openAll } from '../src/server/db.js';
import { openStore } from '../src/server/store.js';
import type { BallTiming } from '../src/server/timing.js';
import { commentator, startFakeGemini, type FakeReply } from './fake-gemini.js';
import { newTestPool, pause, range, startTestServer, TEST_OPTIONS, until, Viewer, wipe } from './helpers.js';

const pool = newTestPool({ idleTimeoutMillis: 0, options: TEST_OPTIONS });
afterAll(() => pool.end());

const good = commentator();
const CASES: [string, ((table: string) => FakeReply) | null][] = [
  ['off', null],
  ['fast', good],
  ['slow', commentator(undefined, { delayMs: 1500 })],
  ['failing', () => ({ status: 503 })],
];

it('bowls on time with Gemini off, fast, slow and failing, with 500 balls waiting and 20 fans', async () => {
  const worst: Record<string, number> = {};
  for (const [name, respond] of CASES) {
    await wipe(pool);
    const store = await openStore(pool);
    // A queue left over from while the server slept.
    for (let n = 0; n < 500; n++) await store.bowl(n);
    await openAll(pool);
    const gemini = await startFakeGemini();
    if (respond) gemini.respond = respond;
    const timings: BallTiming[] = [];
    const server = await startTestServer({
      pool, port: 0, intervalMs: 400, gemini: respond && gemini.settings(), onTiming: (timing) => timings.push(timing),
      logStream: { write: () => {} },
      commentary: {
        maxBatch: 500, timeoutMs: 1000, watchedGapMs: 200, idleGapMs: 300,
        times: { firstPauseMs: 100, longestPauseMs: 200, fallbackAfterMs: 500, fallbackCheckMs: 100 },
      },
    });
    const viewers = range(1, 20).map(() => new Viewer(server.port));
    try {
      await Promise.all(viewers.map((viewer) => viewer.opened()));
      const from = timings.length;
      await pause(6000);
      const during = timings.slice(from);
      expect(during.length, name).toBeGreaterThan(12);
      worst[name] = Math.max(...during.map(({ late, steps }) => late + Object.values(steps).reduce((sum, ms) => sum + ms, 0)));
      const { balls } = viewers[0]!;
      expect(balls.map(({ seq }) => seq)).toEqual(range(balls[0]!.seq, balls.at(-1)!.seq));
      if (respond) expect(gemini.requests.length, name).toBeGreaterThan(2);
      if (name === 'fast') await until(() => viewers.every(({ lines }) => lines.some(({ event }) => event.commentarySource === 'ai')), 'lines');
    } finally {
      for (const viewer of viewers) viewer.drop();
      await server.stop();
      await gemini.stop();
    }
  }
  console.log('Longest delay of a ball in ms:', worst);
  // With 2.5 s between balls, 500 ms is what is left of the 3 s allowed.
  for (const [name, ms] of Object.entries(worst)) expect(ms, name).toBeLessThan(300);
}, 90_000);
