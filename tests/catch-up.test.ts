// Clients that catch up together share reads and copies of stored balls (SPEC 3.5).

import { afterAll, afterEach, beforeAll, expect, it } from 'vitest';
import type { BlockOptions } from '../src/server/blocks.js';
import { openCatchUps } from '../src/server/catch-up.js';
import { openCommentaryStore } from '../src/server/commentary-store.js';
import { createLimit } from '../src/server/limit.js';
import { openStore, type MatchStore } from '../src/server/store.js';
import type { Ball } from '../src/shared/types.js';
import { ballsOverRest, bowlNext, newTestPool, pause, range, startHub, until, Viewer, wipe } from './helpers.js';

const BALLS = 1620;
const pool = newTestPool();
let store: MatchStore;
const cleanups: (() => Promise<unknown> | unknown)[] = [];

beforeAll(async () => {
  await wipe(pool);
  store = await openStore(pool);
  for (let n = 0; n < BALLS; n++) await bowlNext(store);
  // Letters that take more than one byte, and quotes.
  await pool.query(`UPDATE balls SET commentary = 'Größe, चौका 🏏 "' || seq || '"', commentary_source = 'ai' WHERE seq % 3 = 0`);
}, 60_000);
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
afterAll(() => pool.end());

async function start(options: BlockOptions = { keepAfterMs: 0 }, readMs = 0) {
  const reads: number[] = [];
  const counting: MatchStore = {
    ...store,
    async getBalls(since, limit) {
      reads.push(since);
      const balls = await store.getBalls(since, limit);
      if (readMs) await pause(readMs);
      return balls;
    },
  };
  const catchUps = openCatchUps({ demo: counting, sandbox: counting }, createLimit(), options);
  const server = await startHub(counting, { catchUps });
  cleanups.push(server.stop);
  const lines = openCommentaryStore(pool, createLimit(), (keys, isCertain) => catchUps.demo.changed(keys.map(({ seq }) => seq), isCertain));
  const view = (since?: number) => {
    const viewer = new Viewer(server.port, since);
    cleanups.push(() => viewer.drop());
    return viewer;
  };
  return {
    ...server, reads, view, shared: catchUps.demo,
    async addLine(seq: number, line: string) {
      const saved = await lines.saveAi([{ matchId: 'demo', seq, line }]);
      await server.hub.publishCommentary('demo', saved.map((each) => ({ type: 'commentary', seq: each.seq, commentary: each.line, commentarySource: 'ai' })));
    },
    bowl: async () => {
      const ball = await bowlNext(store);
      void server.hub.publish('demo', ball);
      return ball;
    },
  };
}
const lastSeq = async () => (await store.getLast()).seq;
const seqsOf = (viewer: Viewer) => viewer.balls.map(({ seq }) => seq);

it('sends 50 clients with since=0 everything, from one read of each block', async () => {
  const server = await start();
  const end = await lastSeq();
  const viewers = range(1, 50).map(() => server.view(0));
  await Promise.all(viewers.map((viewer) => viewer.reached(end)));
  const wanted = (await store.getBalls(0, 5000)).map((ball) => JSON.stringify(ball));
  for (const viewer of viewers) expect(viewer.frames).toEqual(wanted);
  // Each block once, the last one not being full.
  expect(server.reads.sort((a, b) => a - b)).toEqual([0, 500, 1000, 1500]);
  // And they are live now, without another read.
  const ball = await server.bowl();
  await Promise.all(viewers.map((viewer) => viewer.reached(ball.seq)));
  expect(viewers.every((viewer) => viewer.balls.at(-1)!.seq === ball.seq)).toBe(true);
  expect(server.reads).toHaveLength(4);
}, 60_000);

it('loses and repeats nothing while balls are bowled, from any starting point', async () => {
  // Slow reads, so that many clients share one that began before they joined.
  for (const options of [{ keepAfterMs: 0 }, {}]) {
    const server = await start(options, 15);
    const from = await lastSeq();
    const viewers: { viewer: Viewer; since: number }[] = [];
    let isBowling = true;
    const bowling = (async () => {
      while (isBowling) await server.bowl();
    })();
    for (let n = 0; n < 60; n++) {
      // Often just behind the newest ball, as after a short break.
      const since = n % 2 ? Math.max(0, (await lastSeq()) - (n % 7)) : [0, 1, 499, 500, 501, 999, 1000, from][(n / 2) % 8]!;
      viewers.push({ viewer: server.view(since), since });
      await pause(5);
    }
    await pause(300);
    isBowling = false;
    await bowling;
    const { seq } = await server.bowl();
    for (const { viewer, since } of viewers) {
      await viewer.reached(seq);
      expect(seqsOf(viewer)).toEqual(range(since + 1, seq));
    }
    const all = await ballsOverRest(server.port);
    const whole = viewers.find(({ since }) => since === 0)!;
    expect(whole.viewer.balls).toEqual(all);
    expect(server.errors).toEqual([]);
  }
}, 90_000);

it('reads a changed block again, and only that one', async () => {
  const server = await start();
  const first = server.view(0);
  await first.reached(await lastSeq());
  server.reads.length = 0;
  for (const seq of [700, await lastSeq()]) {
    await pool.query('UPDATE balls SET commentary = NULL, commentary_source = NULL WHERE seq = $1', [seq]);
    await server.addLine(seq, `New line for ${seq}`);
  }
  const end = await lastSeq();
  await until(() => first.lines.length === 2, 'the lines');
  const second = server.view(0);
  await second.reached(end);
  expect(second.balls[699]!.commentary).toBe('New line for 700');
  expect(second.balls.at(-1)!.commentary).toBe(`New line for ${end}`);
  // Only the second block, and the last one.
  expect(server.reads.sort((a, b) => a - b)).toEqual([500, Math.floor((end - 1) / 500) * 500]);
  expect(second.balls).toEqual(await ballsOverRest(server.port));
}, 30_000);

it('gives a line to every client, also when it is saved during a shared read', async () => {
  const server = await start({ keepAfterMs: 0 }, 60);
  await pool.query('UPDATE balls SET commentary = NULL, commentary_source = NULL WHERE seq = 200');
  const early = server.view(0);
  await until(() => server.reads.includes(0), 'the read');
  await server.addLine(200, 'Saved meanwhile');
  const late = server.view(0);
  const end = await lastSeq();
  for (const viewer of [early, late]) {
    await viewer.reached(end);
    await pause(50);
    const line = viewer.lines.find(({ event }) => event.seq === 200)?.event.commentary ?? viewer.balls[199]!.commentary;
    expect(line).toBe('Saved meanwhile');
  }
  expect(late.balls[199]!.commentary).toBe('Saved meanwhile');
});

it('keeps nothing in the first 3 minutes, but still shares reads that happen together', async () => {
  let now = 0;
  const server = await start({ now: () => now }, 40);
  const end = await lastSeq();
  const together = range(1, 20).map(() => server.view(0));
  await Promise.all(together.map((viewer) => viewer.reached(end)));
  expect(server.shared.kept().blocks).toBe(0);
  expect(server.reads.length).toBeLessThan(20);
  now = 3 * 60_000;
  await server.view(0).reached(end);
  expect(server.shared.kept().blocks).toBe(Math.floor((end - 1) / 500) + 1);
  // A save whose outcome isn't known: that block isn't kept for a minute.
  const { blocks } = server.shared.kept();
  server.shared.changed([1], false);
  await server.view(0).reached(end);
  expect(server.shared.kept().blocks).toBe(blocks - 1);
  now += 60_000;
  await server.view(0).reached(end);
  expect(server.shared.kept().blocks).toBe(blocks);
});

it('never keeps more than its fixed size', async () => {
  const probe = await start();
  const end = await lastSeq();
  await probe.view(0).reached(end);
  const { blocks, bytes } = probe.shared.kept();
  const maxKeptBytes = Math.floor((bytes / blocks) * 2.5);
  const server = await start({ keepAfterMs: 0, maxKeptBytes });
  for (let n = 0; n < 3; n++) {
    const viewer = server.view(0);
    await viewer.reached(end);
    expect(seqsOf(viewer)).toEqual(range(1, end));
    expect(server.shared.kept().bytes).toBeLessThanOrEqual(maxKeptBytes);
    expect(server.shared.kept().blocks).toBeGreaterThan(0);
  }
});

it('follows a jump in seq without reading every block in between', async () => {
  const reads: number[] = [];
  const seqs = [...range(1, 700), ...range(900_100, 900_103)];
  const source = { getBalls: async (since: number, limit: number) => {
    reads.push(since);
    return seqs.filter((seq) => seq > since).slice(0, limit).map((seq) => ({ seq }) as Ball);
  } };
  const { demo } = openCatchUps({ demo: source, sandbox: source } as never, createLimit(), { keepAfterMs: 0 });
  const got: number[] = [];
  for (let sent = 0, more = true; more;) {
    const { balls, hasMore } = await demo.after(sent, 900_103);
    got.push(...balls.map(({ seq }) => seq));
    sent = got.at(-1)!;
    more = hasMore;
  }
  expect(got).toEqual(seqs);
  expect(reads.length).toBeLessThan(6);
  expect((await demo.after(900_103, 900_103)).balls).toEqual([]);
});
