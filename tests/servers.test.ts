// Whole servers with their timers, on a real PostgreSQL and real sockets.

import type pg from 'pg';
import { afterAll, afterEach, beforeEach, expect, it } from 'vitest';
import type { RunningServer } from '../src/server/server.js';
import { openStore, type MatchStore } from '../src/server/store.js';
import { startTimer } from '../src/server/timer.js';
import { timingLine, type BallTiming } from '../src/server/timing.js';
import type { Ball } from '../src/shared/types.js';
import { ballsOverRest, bowlNext, newTestPool, pause, range, until, Viewer, wipe, startTestServer } from './helpers.js';

const pool = newTestPool();
const otherPool = newTestPool();
const servers = new Set<RunningServer>();
const viewers: Viewer[] = [];

const start = async (intervalMs: number, on: pg.Pool = pool, port = 0) => {
  const server = await startTestServer({ pool: on, port, intervalMs, logStream: { write: () => {} } });
  servers.add(server);
  return server;
};
const stop = async (server: RunningServer) => {
  servers.delete(server);
  await server.stop();
};
const view = (port: number, since?: number) => {
  const viewer = new Viewer(port, since);
  viewers.push(viewer);
  return viewer;
};
const seqs = (balls: Ball[]) => balls.map((ball) => ball.seq);
const gaps = (balls: Ball[]) =>
  balls.slice(1).map((ball, i) => Date.parse(ball.emittedAt) - Date.parse(balls[i]!.emittedAt));

beforeEach(() => wipe(pool));
afterEach(async () => {
  for (const viewer of viewers.splice(0)) viewer.drop();
  await Promise.all([...servers].map(stop));
});
afterAll(() => Promise.all([pool.end(), otherPool.end()]));

it('bowls each ball one interval after the stored time of the last', async () => {
  const server = await start(200);
  const viewer = view(server.port, 0);
  await viewer.reached(8);
  // Node timers may fire 1 ms early. The upper limit leaves room for a busy computer.
  for (const gap of gaps(viewer.balls)) {
    expect(gap).toBeGreaterThanOrEqual(198);
    expect(gap).toBeLessThan(300);
  }
});

it('after downtime bowls one ball at once, then waits as usual', async () => {
  const store = await openStore(pool);
  await bowlNext(store);
  await pool.query(`UPDATE balls SET emitted_at = now() - interval '1 hour'`);
  const started = Date.now();
  const server = await start(400);
  const viewer = view(server.port, 0);
  await viewer.reached(3);
  const [, second, third] = viewer.balls;
  expect(Date.parse(second!.emittedAt) - started).toBeLessThan(300);
  expect(Date.parse(third!.emittedAt) - Date.parse(second!.emittedAt)).toBeGreaterThanOrEqual(398);
  expect((await store.getLast()).seq).toBe(3);
});

it('restarted soon after a ball, waits for the rest of the interval', async () => {
  const store = await openStore(pool);
  const first = await bowlNext(store);
  const server = await start(500);
  const viewer = view(server.port, 1);
  await viewer.reached(2);
  expect(Date.parse(viewer.balls[0]!.emittedAt) - Date.parse(first.emittedAt)).toBeGreaterThanOrEqual(498);
});

it('gives clients of two servers one continuous stream', async () => {
  const [one, two] = await Promise.all([start(25), start(25, otherPool)]);
  const all = [one, one, two, two].map((server) => view(server.port, 0));
  await Promise.all(all.map((viewer) => viewer.reached(120)));
  for (const viewer of all) expect(seqs(viewer.balls).slice(0, 120)).toEqual(range(1, 120));
  // Two timers must not make play faster.
  for (const gap of gaps(all[0]!.balls)) expect(gap).toBeGreaterThanOrEqual(23);

  await stop(one);
  const { lastSeq } = all[2]!;
  await all[2]!.reached(lastSeq + 40);
  await stop(two);
  const stored = await (await openStore(pool)).getBalls(0, 1000);
  expect(seqs(stored)).toEqual(range(1, stored.length));
  expect(all[2]!.balls).toEqual(stored);
  expect(all[3]!.balls).toEqual(stored);
}, 30_000);

it('stops cleanly in the middle of an over, and a restart continues from the next seq', async () => {
  const first = await start(40);
  const viewer = view(first.port, 0);
  await until(() => viewer.balls.at(-1)?.over === 2 && viewer.balls.at(-1)?.ball === 3, 'ball 2.3');
  await stop(first);
  await viewer.closed();
  expect(viewer.closeCode).toBe(1001);

  // The last ball reached the client before the socket closed, and nothing followed it.
  const store = await openStore(pool);
  const before = await store.getMatch();
  expect(viewer.lastSeq).toBe(before.lastSeq);
  expect(before.legalBalls % 6).not.toBe(0);
  await pause(150);
  expect((await store.getLast()).seq).toBe(before.lastSeq);

  const second = await start(40);
  viewer.resume(second.port);
  await viewer.reached(before.lastSeq + 20);
  expect(viewer.balls[before.lastSeq]).toMatchObject({ seq: before.lastSeq + 1, over: 2 });
  expect(seqs(viewer.balls)).toEqual(range(1, viewer.lastSeq));
});

it('keeps trying when the database fails, without stopping or skipping a seq', async () => {
  const server = await start(20);
  const viewer = view(server.port, 0);
  await viewer.reached(5);
  await pool.query(`
    CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'forced failure'; END $$;
    CREATE TRIGGER fail BEFORE UPDATE ON matches FOR EACH ROW EXECUTE FUNCTION refuse();`);
  await pause(400);
  const during = viewer.lastSeq;
  await pause(400);
  expect(viewer.lastSeq).toBe(during);
  await pool.query('DROP TRIGGER fail ON matches; DROP FUNCTION refuse()');
  // And lose every connection, including any in use.
  await viewer.reached(during + 5);
  await pool.query(
    `SELECT pg_terminate_backend(pid) FROM pg_stat_activity
     WHERE application_name = current_setting('application_name') AND pid <> pg_backend_pid()`,
  );
  await viewer.reached(during + 25);
  const received = viewer.balls;
  expect(received).toEqual((await ballsOverRest(server.port)).slice(0, received.length));
}, 30_000);

it('publishes a ball once when its save succeeded but the reply was lost', async () => {
  const store = await openStore(pool);
  let lost = 0;
  const unreliable: MatchStore = {
    ...store,
    async bowl(expected) {
      const ball = await store.bowl(expected);
      if (expected === 3 && ball !== 'stale') {
        lost++;
        throw new Error('connection lost after commit');
      }
      return ball;
    },
  };
  const published: Ball[] = [];
  const timer = startTimer({
    store: unreliable, intervalMs: 5, publish: (ball) => void published.push(ball), onError: () => {},
  });
  await until(() => published.length >= 10, 'ten balls');
  await timer.stop();
  expect(lost).toBe(1);
  expect(published).toEqual(await store.getBalls(0, 1000));
});

it('times each step of a ball, and blames the right one for a delay', async () => {
  await openStore(pool);
  // Inserting ball 3 is slow, and so is committing ball 5, whose check runs only at the commit.
  await pool.query(`
    CREATE OR REPLACE FUNCTION slow_ball() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN PERFORM pg_sleep(0.2); RETURN NEW; END $$;
    CREATE TRIGGER slow_insert BEFORE INSERT ON balls
      FOR EACH ROW WHEN (NEW.seq = 3) EXECUTE FUNCTION slow_ball();
    CREATE CONSTRAINT TRIGGER slow_commit AFTER INSERT ON balls DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW WHEN (NEW.seq = 5) EXECUTE FUNCTION slow_ball()`);
  try {
    const timings: BallTiming[] = [];
    const server = await startTestServer({
      pool, port: 0, intervalMs: 300, onTiming: (timing) => timings.push(timing),
    });
    servers.add(server);
    await view(server.port).opened();
    await until(() => timings.length >= 6, 'six timings');

    expect(timings.slice(0, 6).map((timing) => timing.seq)).toEqual(range(1, 6));
    for (const { seq, clients, steps } of timings.slice(1, 6)) {
      expect(clients).toBe(1);
      expect(steps.write! > 190, `slow write of ball ${seq}`).toBe(seq === 3);
      expect(steps.commit! > 190, `slow commit of ball ${seq}`).toBe(seq === 5);
    }
    // Only numbers, so the seed can't get into the log.
    expect(timingLine(timings[2]!)).toMatch(/^timing( [a-z]+=\d+){10}$/);
  } finally {
    await Promise.all([...servers].map(stop));
    await pool.query('DROP FUNCTION slow_ball CASCADE');
  }
});
