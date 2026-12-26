// over_result messages, on whole servers with a real PostgreSQL.

import type pg from 'pg';
import { afterAll, afterEach, beforeEach, expect, it } from 'vitest';
import type { RunningServer } from '../src/server/server.js';
import { openStore } from '../src/server/store.js';
import { bucketOf, pointsFor } from '../src/shared/predictions.js';
import type { Ball, OverResult } from '../src/shared/types.js';
import {
  addFans, bowlNext, newTestPool, openNow, pause, predict, range, SCHEMA, startHub, startTestServer, until, Viewer, wipe,
} from './helpers.js';

const pool = newTestPool();
const otherPool = newTestPool();
const servers = new Set<RunningServer>();
const viewers: Viewer[] = [];
const cleanups: (() => Promise<unknown>)[] = [];

const start = async (intervalMs: number, on: pg.Pool = pool) => {
  const server = await startTestServer({ pool: on, port: 0, intervalMs, logStream: { write: () => {} } });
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
beforeEach(() => wipe(pool));
afterEach(async () => {
  for (const viewer of viewers.splice(0)) viewer.drop();
  await Promise.all([...servers].map(stop));
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
afterAll(() => Promise.all([pool.end(), otherPool.end()]));

/** The result of every over, worked out from the balls alone. The last over may not have ended. */
function overResults(balls: Ball[]): { result: OverResult; after: number }[] {
  const overs: Ball[][] = [];
  for (const [index, ball] of balls.entries()) {
    const previous = balls[index - 1];
    if (previous?.over === ball.over && previous.innings === ball.innings && !previous.result) overs.at(-1)!.push(ball);
    else overs.push([ball]);
  }
  return overs.map((own) => {
    const runs = own.reduce((sum, ball) => sum + ball.runs, 0);
    const { innings, over, seq } = own.at(-1)!;
    return { after: seq, result: { type: 'over_result', innings, over, runs, bucket: bucketOf(runs) } };
  });
}

it('sends each result once, right after the last ball, to clients of both servers', async () => {
  const [one, two] = await Promise.all([start(25), start(25, otherPool)]);
  const all = [view(one.port, 0), view(one.port), view(two.port, 0), view(two.port)];
  await Promise.all(all.map((viewer) => viewer.opened()));
  const fans = await addFans(pool, 'A', 'B');
  let finished = false;
  const predicting = (async () => {
    // Overs last only about 150 ms here, so most picks land and some are too late.
    while (!finished) {
      const open = await openNow(one.port);
      if (open) await Promise.all(fans.map((fan, n) => predict([one, two][n]!.port, fan, { ...open, bucket: '6-10' })));
      await pause(20);
    }
  })();
  // One whole match, and the start of the next.
  await until(() => all[0]!.balls.some((ball) => ball.result), 'a result', 45_000);
  await all[0]!.reached(all[0]!.lastSeq + 40);
  finished = true;
  await predicting;
  await Promise.all([stop(one), stop(two)]);

  const stored = await (await openStore(pool)).getBalls(0, 2000);
  for (const viewer of all) {
    const from = viewer.balls[0]!.seq;
    // While a client is catching up it gets no results, so compare from the first one it got.
    const right = overResults(stored).filter(({ after }) => after >= Math.max(from, viewer.overs[0]!.after));
    expect(viewer.overs[0]!.after).toBeLessThan(from + 40);
    expect(viewer.overs.length).toBeGreaterThan(20);
    expect(viewer.overs).toEqual(right.slice(0, viewer.overs.length));
    // At most the last over is without a result, and one cut off by stopping the servers.
    expect(right.length - viewer.overs.length).toBeLessThanOrEqual(2);
    // The messages changed nothing about the balls.
    const { length } = viewer.balls;
    expect(viewer.balls).toEqual(stored.slice(from - 1, from - 1 + length));
    // One server may have bowled the last ball just as the other was stopping.
    expect(stored.at(-1)!.seq - viewer.lastSeq).toBeLessThanOrEqual(2);
  }

  // Both servers scored, and every over is right.
  const { rows } = await pool.query(
    `SELECT p.innings, p.over_no, p.bucket, p.status, p.points, c.first_seq::integer AS first_seq
     FROM predictions p JOIN match_cycles c USING (match_id, cycle_no)`,
  );
  const settled = rows.filter((row) => row.status !== 'pending');
  expect(settled.length).toBeGreaterThan(20);
  expect(rows.length - settled.length).toBeLessThanOrEqual(4);
  for (const row of settled) {
    const end = stored.find((ball) => ball.result && ball.seq >= row.first_seq)?.seq ?? Infinity;
    const own = stored.filter((ball) =>
      ball.seq >= row.first_seq && ball.seq <= end && ball.innings === row.innings && ball.over === row.over_no);
    const right = own.length === 0 ? 0 : pointsFor(row.bucket, own.reduce((sum, ball) => sum + ball.runs, 0));
    expect([row.status, row.points]).toEqual([own.length === 0 ? 'void' : 'scored', right]);
  }
}, 60_000);

it('settles an over bowled by a server that does not score, before announcing it', async () => {
  const oldPool = newTestPool({ application_name: 'old_server' });
  cleanups.push(() => oldPool.end());
  const old = await openStore(oldPool);
  await pool.query(`
    CREATE OR REPLACE FUNCTION ${SCHEMA}.skip_old() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF current_setting('application_name') = 'old_server' THEN RETURN NULL; END IF; RETURN NEW; END $$;
    CREATE TRIGGER skip_old BEFORE UPDATE ON predictions FOR EACH ROW EXECUTE FUNCTION ${SCHEMA}.skip_old()`);
  const [asha] = await addFans(pool, 'Asha');
  const server = await start(250);
  const viewer = view(server.port, 0);
  await viewer.reached(1);
  expect(await predict(server.port, asha!, { innings: 1, over: 2, bucket: '0-5' })).toBe(201);
  // The old server is always first, so this one only passes its balls on.
  let statusAtResult: string | undefined;
  const bowling = (async () => {
    while ((await old.getMatch()).currentOver < 3) {
      await pause(120);
      await bowlNext(old);
    }
  })();
  await until(() => viewer.overs.some(({ result }) => result.over === 2), 'the result of over 2');
  statusAtResult = (await pool.query('SELECT status FROM predictions')).rows[0].status;
  await bowling;
  expect(statusAtResult).toBe('scored');
  const own = viewer.balls.filter((ball) => ball.innings === 1 && ball.over === 2);
  const points = pointsFor('0-5', own.reduce((sum, ball) => sum + ball.runs, 0));
  expect((await pool.query('SELECT points FROM predictions')).rows).toEqual([{ points }]);
}, 30_000);

it('sends a result only to live clients that have the last ball', async () => {
  const store = await openStore(pool);
  for (let n = 0; n < 20; n++) await bowlNext(store);
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  let isHeld = false;
  const server = await startHub({
    ...store,
    async getBalls(since, limit) {
      if (isHeld) await held;
      return store.getBalls(since, limit);
    },
  });
  cleanups.push(server.stop);
  const live = view(server.port, 20);
  await live.opened();
  await pause(100);
  isHeld = true;
  const catchingUp = view(server.port, 0);
  await catchingUp.opened();
  const result: OverResult = { type: 'over_result', innings: 1, over: 4, runs: 7, bucket: '6-10' };
  const ball = await bowlNext(store);
  await server.hub.publish('demo', ball);
  server.hub.publishOver('demo', result, 21);
  server.hub.publishOver('demo', result, 20); // Not the ball this client has.
  release();
  await catchingUp.reached(21);
  await live.reached(21);
  await pause(50);
  expect(live.overs).toEqual([{ result, after: 21 }]);
  expect(catchingUp.overs).toEqual([]);
  expect(catchingUp.balls.map(({ seq }) => seq)).toEqual(range(1, 21));
});
