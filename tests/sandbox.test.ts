// The simulate endpoint and the sandbox match, on whole servers with a real PostgreSQL.

import type pg from 'pg';
import { afterAll, afterEach, beforeEach, expect, it } from 'vitest';
import type { RunningServer, ServerOptions } from '../src/server/server.js';
import { openStore } from '../src/server/store.js';
import type { AuthResponse, Ball, MatchesResponse } from '../src/shared/types.js';
import { ballsOverRest, newTestPool, pause, range, startTestServer, TEST_AUTH, until, Viewer, wipe } from './helpers.js';

const pool = newTestPool();
const otherPool = newTestPool();
const servers = new Set<RunningServer>();
const viewers: Viewer[] = [];
let logged: string[] = [];

const start = async (intervalMs: number, on: pg.Pool = pool, more: Partial<ServerOptions> = {}) => {
  const server = await startTestServer({
    pool: on, port: 0, intervalMs, logStream: { write: (line) => logged.push(line) }, ...more,
  });
  servers.add(server);
  return server;
};
const stop = async (server: RunningServer) => {
  servers.delete(server);
  await server.stop();
};
const view = ({ port }: RunningServer, id: string, since: number) => {
  const viewer = new Viewer(port, since, {}, id);
  viewers.push(viewer);
  return viewer;
};
const seqs = (balls: Ball[]) => balls.map((ball) => ball.seq);

async function post(server: RunningServer, path: string, body?: unknown, token = '') {
  const response = await fetch(`http://localhost:${server.port}${path}`, {
    method: 'POST',
    headers: {
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, text, body: JSON.parse(text) };
}
const adminToken = async (server: RunningServer) => {
  const { adminEmail: email, adminPassword: password } = TEST_AUTH;
  return ((await post(server, '/api/auth/login', { email, password })).body as AuthResponse).token;
};
const matches = async (server: RunningServer) =>
  ((await (await fetch(`http://localhost:${server.port}/api/matches`)).json()) as MatchesResponse).matches;
const finished = (viewer: Viewer) => until(() => viewer.frames.some((frame) => !frame.includes('"result":null')), 'a result');

beforeEach(async () => {
  logged = [];
  await wipe(pool);
});
afterEach(async () => {
  for (const viewer of viewers.splice(0)) viewer.drop();
  await Promise.all([...servers].map(stop));
});
afterAll(() => Promise.all([pool.end(), otherPool.end()]));

const SANDBOX = '/api/matches/sandbox/simulate';

it('checks login, then role, then the match, then the body', async () => {
  const server = await start(1000);
  const admin = await adminToken(server);
  const fan = (await post(server, '/api/auth/signup', { email: 'f@example.com', password: '123456', name: 'F' })).body.token;
  const wrong = '/api/matches/other/simulate';
  for (const [path, body, token, status, code] of [
    [wrong, '{', '', 401, 'unauthorized'],
    [wrong, '{', fan, 403, 'forbidden'],
    [wrong, '{', admin, 404, 'not_found'],
    ...['{', 'null', '[]', '7', { seed: -1 }, { seed: 1.5 }, { seed: '1' }, { seed: 2 ** 53 }, { seed: null },
      { scenario: 'rain' }, { scenario: null }, { scenario: 'toString' }]
      .map((body) => [SANDBOX, body, admin, 400, 'invalid_request'] as const),
  ] as const) {
    const response = await post(server, path, body, token);
    expect(response.status, `${path} ${JSON.stringify(body)}`).toBe(status);
    expect(response.body).toEqual({ error: { code, message: expect.any(String) } });
  }
  expect((await matches(server))[1]!.status).toBe('idle');
});

it.each([
  ['no body', undefined, 'standard'],
  ['an empty JSON body', '', 'standard'],
  ['an empty object', {}, 'standard'],
  ['a seed and a scenario', { seed: 0, scenario: 'tie', role: 'x' }, 'tie'],
  ['the largest seed', { seed: Number.MAX_SAFE_INTEGER, scenario: 'extras' }, 'extras'],
])('starts a match with %s', async (_what, body, scenario) => {
  const server = await start(1000);
  const response = await post(server, SANDBOX, body, await adminToken(server));
  expect(response.status).toBe(202);
  expect(response.body).toEqual({ status: 'started', matchId: 'sandbox' });
  const { rows } = await pool.query(`SELECT seed, scenario FROM match_cycles WHERE match_id = 'sandbox'`);
  expect(rows).toEqual([
    { scenario, seed: typeof body === 'object' && 'seed' in body ? String(body.seed) : expect.any(String) },
  ]);
});

it('plays one match and stops, then continues seq in the next, and never touches demo', async () => {
  const server = await start(4);
  const token = await adminToken(server);
  const viewer = view(server, 'sandbox', 0);
  const demo = view(server, 'demo', 0);
  await demo.reached(20);

  const [first, idle] = await matches(server);
  expect(first!.id).toBe('demo');
  expect(idle).toEqual({
    id: 'sandbox', team1: null, team2: null, status: 'idle', venue: null, currentInnings: 1,
    currentOver: 0, score: 0, wickets: 0, legalBalls: 0, runRate: 0, target: null,
    battingTeam: null, mode: 'simulation', lastSeq: 0, matchStartSeq: 1, lastResult: null, overs: '0.0',
  });

  expect((await post(server, SANDBOX, { seed: 5, scenario: 'tie' }, token)).body.status).toBe('started');
  await viewer.reached(5);
  expect((await matches(server))[1]).toMatchObject({ status: 'live', matchStartSeq: 1, lastResult: null });
  expect((await post(server, SANDBOX, {}, token)).body.status).toBe('already_running');
  await finished(viewer);
  await pause(150);
  const end = viewer.lastSeq;
  expect(viewer.balls.at(-1)).toMatchObject({ seq: end, result: 'Match tied', innings: 2 });
  expect(seqs(viewer.balls)).toEqual(range(1, end));
  // The stored copy has the result too, although no match follows.
  expect(await ballsOverRest(server.port, 0, 'sandbox')).toEqual(viewer.balls);
  const [, done] = await matches(server);
  const chase = viewer.balls.filter((ball) => ball.innings === 2);
  expect(done).toMatchObject({
    status: 'completed', lastSeq: end, matchStartSeq: 1, lastResult: 'Match tied', currentInnings: 2,
    score: chase.reduce((sum, ball) => sum + ball.runs, 0), battingTeam: chase[0]!.battingTeam,
  });

  expect((await post(server, SANDBOX, {}, token)).body.status).toBe('started');
  await viewer.reached(end + 3);
  expect(seqs(viewer.balls)).toEqual(range(1, viewer.lastSeq));
  expect((await matches(server))[1]).toMatchObject({ status: 'live', matchStartSeq: end + 1, lastResult: 'Match tied' });

  expect((await post(server, '/api/matches/demo/simulate', { seed: 5 }, token)).body)
    .toEqual({ status: 'already_running', matchId: 'demo' });
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM match_cycles WHERE match_id = 'demo' AND seed = 5`);
  expect(rows[0].n).toBe(0);
  expect(seqs(demo.balls)).toEqual(range(1, demo.lastSeq));
}, 30_000);

it('starts only one match for ten requests together, on two servers', async () => {
  const [one, two] = [await start(1000), await start(1000, otherPool)];
  const token = await adminToken(one);
  const all = await Promise.all(range(1, 10).map((n) => post(n % 2 ? one : two, SANDBOX, {}, token)));
  expect(all.map((response) => response.status)).toEqual(Array(10).fill(202));
  expect(all.filter((response) => response.body.status === 'started')).toHaveLength(1);
  const { rows } = await pool.query(`SELECT count(*)::int AS n FROM match_cycles WHERE match_id = 'sandbox'`);
  expect(rows[0].n).toBe(1);
});

it('resumes after a restart, and does not start a finished match again', async () => {
  const first = await start(5);
  const before = view(first, 'sandbox', 0);
  await post(first, SANDBOX, { seed: 9, scenario: 'all_out' }, await adminToken(first));
  await before.reached(30);
  await stop(first);
  const at = (await (await openStore(pool, 'sandbox')).getLast()).seq;

  const second = await start(5);
  const after = view(second, 'sandbox', 0);
  await finished(after);
  expect(after.lastSeq).toBeGreaterThan(at);
  expect(seqs(after.balls)).toEqual(range(1, after.lastSeq));
  await stop(second);

  const third = await start(5);
  await pause(150);
  expect((await matches(third))[1]).toMatchObject({ status: 'completed', lastSeq: after.lastSeq });
}, 30_000);

it('is continued by a server that was idle when another one started it and stopped', async () => {
  const [old, next] = [await start(5), await start(5, otherPool, { idleCheckMs: 100 })];
  const viewer = view(next, 'sandbox', 0);
  await viewer.opened();
  await post(old, SANDBOX, {}, await adminToken(old));
  await stop(old);
  await finished(viewer);
  expect(seqs(viewer.balls)).toEqual(range(1, viewer.lastSeq));
}, 30_000);

it('does not delay demo, even when sandbox is stuck', async () => {
  const server = await start(100);
  await post(server, SANDBOX, {}, await adminToken(server));
  const demo = view(server, 'demo', 0);
  const sandbox = view(server, 'sandbox', 0);
  await sandbox.reached(3);
  // Holds the sandbox row, so its next ball waits.
  const client = await pool.connect();
  await client.query(`BEGIN; SELECT * FROM matches WHERE id = 'sandbox' FOR UPDATE`);
  const from = demo.lastSeq;
  await demo.reached(from + 15);
  const stuckAt = sandbox.lastSeq;
  await client.query('ROLLBACK');
  client.release();
  await sandbox.reached(stuckAt + 3);

  const times = demo.balls.map((ball) => Date.parse(ball.emittedAt));
  const gaps = times.slice(1).map((time, index) => time - times[index]!);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(98);
  expect(Math.max(...gaps)).toBeLessThan(200);
  expect(seqs(demo.balls)).toEqual(range(1, demo.lastSeq));
});

it('does not delay balls while many accounts are created', async () => {
  const server = await start(100);
  const demo = view(server, 'demo', 0);
  await demo.reached(3);
  const created = await Promise.all(
    range(1, 40).map((n) => post(server, '/api/auth/signup', { email: `u${n}@example.com`, password: '123456', name: 'U' })),
  );
  expect(created.every((response) => response.status === 201)).toBe(true);
  await demo.reached(demo.lastSeq + 2);
  const gaps = demo.times.slice(1).map((time, index) => time - demo.times[index]!);
  expect(Math.max(...gaps)).toBeLessThan(250);
});

it('never sends or logs the seed an admin chose', async () => {
  const seed = 8_123_456_789_012_345;
  const server = await start(5);
  const token = await adminToken(server);
  const viewer = view(server, 'sandbox', 0);
  const seen = [(await post(server, SANDBOX, { seed }, token)).text];
  await viewer.reached(20);
  // The error's detail quotes the row, seed included.
  await pool.query(`ALTER TABLE match_cycles ADD CONSTRAINT refuse CHECK (result IS NULL) NOT VALID`);
  await until(() => logged.join('').includes('refuse'), 'the failure to be logged');
  seen.push(JSON.stringify(await matches(server)), JSON.stringify(await ballsOverRest(server.port, 0, 'sandbox')));
  expect([...seen, ...logged, ...viewer.frames].join('')).not.toContain(String(seed));
}, 30_000);
