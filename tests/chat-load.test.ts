// 50 fans chatting while Gemini is slow must not hold up balls or other requests.

import { afterAll, expect, it } from 'vitest';
import { openAll } from '../src/server/db.js';
import { openStore } from '../src/server/store.js';
import type { BallTiming } from '../src/server/timing.js';
import { startFakeGemini, verdictFor } from './fake-gemini.js';
import { addFans, newTestPool, pause, range, say, startTestServer, TEST_OPTIONS, until, Viewer, wipe } from './helpers.js';

// As on a real server: connections stay open, and each commit waits for the disk.
const pool = newTestPool({ idleTimeoutMillis: 0, options: TEST_OPTIONS });
afterAll(() => pool.end());

it('keeps balls and other requests on time while 50 fans chat and Gemini takes 1.9 s', async () => {
  await wipe(pool);
  await openStore(pool);
  const fans = await addFans(pool, ...range(1, 50).map((n) => `Fan ${n}`));
  await openAll(pool);
  const gemini = await startFakeGemini();
  gemini.respond = (message) => ({ ...verdictFor(message), delayMs: 1900 });
  const timings: BallTiming[] = [];
  const server = await startTestServer({
    pool, port: 0, intervalMs: 500, gemini: gemini.settings(), onTiming: (timing) => timings.push(timing), logStream: { write: () => {} },
  });
  const viewers = fans.map(() => new Viewer(server.port));
  try {
    await Promise.all(viewers.map((viewer) => viewer.opened()));
    const from = timings.length;
    let chatting = true;
    const others: number[] = [];
    const asking = (async () => {
      while (chatting) {
        const started = performance.now();
        const response = await fetch(`http://localhost:${server.port}/api/matches`);
        await response.arrayBuffer();
        expect(response.status).toBe(200);
        others.push(performance.now() - started);
        await pause(50);
      }
    })();
    // Three rounds of 50 messages, each sent together.
    const replies = [];
    for (const round of [1, 2, 3]) {
      replies.push(...(await Promise.all(fans.map((fan) => say(server.port, fan, `round ${round} from ${fan.name}`)))));
    }
    chatting = false;
    await asking;
    expect(replies.filter(({ status }) => status !== 201)).toEqual([]);
    expect(Math.max(...replies.map(({ ms }) => ms))).toBeLessThan(2500);
    expect(Math.max(...others)).toBeLessThan(500);

    await until(() => viewers.every((viewer) => viewer.chats.length === 150), 'every message on every page');
    for (const { chats } of viewers) expect(new Set(chats.map(({ id }) => id)).size).toBe(150);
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
