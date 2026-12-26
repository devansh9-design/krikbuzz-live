// Many predictions at once must not delay a ball. A whole server with a real PostgreSQL.

import { spawn } from 'node:child_process';
import { text } from 'node:stream/consumers';
import { afterAll, expect, it } from 'vitest';
import { openAll } from '../src/server/db.js';
import { openStore } from '../src/server/store.js';
import type { BallTiming } from '../src/server/timing.js';
import { addFans, bowlNext, newTestPool, openNow, range, startTestServer, TEST_OPTIONS, until, Viewer, wipe } from './helpers.js';

// As on a real server: connections stay open, and each commit waits for the disk.
const pool = newTestPool({ idleTimeoutMillis: 0, options: TEST_OPTIONS });
afterAll(() => pool.end());

it('saves balls on time while 500 fans predict together and clients catch up', async () => {
  await wipe(pool);
  const store = await openStore(pool);
  for (let n = 0; n < 600; n++) await bowlNext(store);
  while ((await store.getMatch()).currentOver > 10) await bowlNext(store);
  const fans = await addFans(pool, ...range(1, 500).map((n) => `Fan ${n}`));
  await openAll(pool);
  const timings: BallTiming[] = [];
  const server = await startTestServer({
    pool, port: 0, intervalMs: 1000, onTiming: (timing) => timings.push(timing), logStream: { write: () => {} },
  });
  const watcher = new Viewer(server.port);
  try {
    // Early in an over, so that the next one stays open for a while.
    await until(() => watcher.balls.at(-1)?.ball === 1, 'a new over');
    const open = (await openNow(server.port))!;
    const from = watcher.lastSeq;
    const burst = spawn(process.execPath, ['tests/prediction-burst.mjs'], { stdio: ['pipe', 'pipe', 'inherit'] });
    burst.stdin.end(JSON.stringify({
      port: server.port, clients: 40, tokens: fans.map((fan) => fan.token), body: { ...open, bucket: '6-10' },
    }));
    // Overs last about 6 s here, not 15 s, so the last few may be too late. Nothing else may go wrong.
    const { 201: accepted, 409: refused = 0, ...others } = JSON.parse(await text(burst.stdout));
    expect(others).toEqual({});
    expect(accepted + refused).toBe(500);
    expect(accepted).toBeGreaterThan(100);
    await until(() => watcher.overs.some(({ result }) => result.over === open.over && result.innings === open.innings), 'its result');

    const during = timings.filter(({ seq }) => seq > from);
    expect(during.length).toBeGreaterThan(5);
    // From being due to being sent. It includes scoring them all with the over's last ball.
    const delays = during.map(({ late, steps }) => late + Object.values(steps).reduce((sum, ms) => sum + ms, 0));
    // With 2.5 s between balls, this is what is left of the 3 s allowed.
    expect(Math.max(...delays)).toBeLessThan(500);
    const { rows } = await pool.query('SELECT status, count(*)::int AS n FROM predictions GROUP BY status');
    expect(rows).toEqual([{ status: 'scored', n: accepted }]);
  } finally {
    watcher.drop();
    await server.stop();
  }
}, 60_000);
