// 50 fans asking while Gemini is slow must not hold up balls or other requests.

import { afterAll, expect, it } from 'vitest';
import { openAll } from '../src/server/db.js';
import { openStore } from '../src/server/store.js';
import type { BallTiming } from '../src/server/timing.js';
import type { AskResponse } from '../src/shared/types.js';
import { answer, startFakeGemini } from './fake-gemini.js';
import { addFans, newTestPool, pause, range, startTestServer, TEST_OPTIONS, Viewer, wipe } from './helpers.js';

// As on a real server: connections stay open, and each commit waits for the disk.
const pool = newTestPool({ idleTimeoutMillis: 0, options: TEST_OPTIONS });
afterAll(() => pool.end());

it('keeps balls and other requests on time while 50 fans ask and Gemini is slow', async () => {
  await wipe(pool);
  await openStore(pool);
  const fans = await addFans(pool, ...range(1, 50).map((n) => `Fan ${n}`));
  await openAll(pool);
  const gemini = await startFakeGemini();
  const timings: BallTiming[] = [];
  const server = await startTestServer({
    pool, port: 0, intervalMs: 500, gemini: gemini.settings(), onTiming: (timing) => timings.push(timing), logStream: { write: () => {} },
  });
  const viewers = fans.map(() => new Viewer(server.port));
  try {
    await Promise.all(viewers.map((viewer) => viewer.opened()));
    const from = timings.length;
    let isAsking = true;
    const others: number[] = [];
    const asking = (async () => {
      while (isAsking) {
        const started = performance.now();
        const response = await fetch(`http://localhost:${server.port}/api/matches`);
        await response.arrayBuffer();
        expect(response.status).toBe(200);
        others.push(performance.now() - started);
        await pause(50);
      }
    })();
    // Three rounds of 50 questions, each sent together. Gemini is too slow for the last one.
    const replies: { status: number; source: string; ms: number }[] = [];
    for (const delayMs of [0, 3000, 9000]) {
      gemini.respond = () => ({ body: answer({ query: 'score' }), delayMs });
      replies.push(...(await Promise.all(fans.map(async (fan) => {
        const started = performance.now();
        const response = await fetch(`http://localhost:${server.port}/api/matches/demo/ask`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan.token}` },
          body: JSON.stringify({ question: 'What’s the score?' }),
        });
        const { answerSource, refused } = (await response.json()) as AskResponse;
        expect(refused).toBe(false);
        return { status: response.status, source: answerSource, ms: performance.now() - started };
      }))));
    }
    isAsking = false;
    await asking;
    expect(replies.filter(({ status }) => status !== 200)).toEqual([]);
    expect(replies.map(({ source }) => source)).toEqual([...Array(100).fill('ai'), ...Array(50).fill('fallback')]);
    expect(Math.max(...replies.map(({ ms }) => ms))).toBeLessThan(5000);
    expect(Math.max(...others)).toBeLessThan(500);

    const during = timings.slice(from);
    expect(during.length).toBeGreaterThan(8);
    const delays = during.map(({ late, steps }) => late + Object.values(steps).reduce((sum, ms) => sum + ms, 0));
    // With 2.5 s between balls, this is what is left of the 3 s allowed.
    expect(Math.max(...delays)).toBeLessThan(500);
    const { balls } = viewers[0]!;
    expect(balls.map(({ seq }) => seq)).toEqual(range(balls[0]!.seq, balls.at(-1)!.seq));
  } finally {
    for (const viewer of viewers) viewer.drop();
    await server.stop();
    await gemini.stop();
  }
}, 60_000);
