// Separate from servers.test.ts only because it is slow, so that the two run side by side.

import { afterAll, beforeEach, expect, it } from 'vitest';
import { startServer } from '../src/server/server.js';
import { openStore } from '../src/server/store.js';
import { newTestPool, pause, until, Viewer, wipe } from './helpers.js';

const pool = newTestPool();
beforeEach(() => wipe(pool));
afterAll(() => pool.end());

it('recovers clients dropped at random and at every innings and match change', async () => {
  const server = await startServer({ pool, port: 0, intervalMs: 4 });
  const view = () => new Viewer(server.port, 0);
  const steady = view();
  const random = Array.from({ length: 8 }, () => view());
  const atChanges = view();
  let changes = 0;
  let handled = 0;
  let running = true;

  const droppers = random.map(async (viewer) => {
    while (running) {
      await pause(Math.random() * 150);
      viewer.drop();
      await pause(Math.random() * 60);
      viewer.resume();
    }
  });
  const watcher = (async () => {
    while (running) {
      await pause(1);
      const last = steady.balls.at(-1);
      const before = steady.balls.at(-2);
      if (!last || last.seq === handled) continue;
      if (last.result || (before && before.innings !== last.innings)) {
        handled = last.seq;
        changes++;
        atChanges.drop();
        await pause(Math.random() * 20);
        atChanges.resume();
      }
    }
  })();

  await until(() => steady.frames.filter((frame) => !frame.includes('"result":null')).length >= 3, 'three results', 50_000);
  running = false;
  await Promise.all([...droppers, watcher]);
  const end = steady.lastSeq + 20;
  await Promise.all([steady, atChanges, ...random].map((viewer) => viewer.reached(end)));
  await server.stop();

  expect(changes).toBeGreaterThanOrEqual(5);
  const stored = await (await openStore(pool)).getBalls(0, 100_000);
  for (const viewer of [steady, atChanges, ...random]) {
    expect(viewer.balls).toEqual(stored.slice(0, viewer.frames.length));
  }
}, 60_000);
