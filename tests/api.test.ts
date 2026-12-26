import { afterAll, beforeEach, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server/app.js';
import { openAccounts } from '../src/server/accounts.js';
import { NO_AI } from '../src/server/ai.js';
import type { Ask } from '../src/server/ask.js';
import { openChat } from '../src/server/chat.js';
import { createLimit } from '../src/server/limit.js';
import { openPredictions } from '../src/server/predictions.js';
import { openStores, type MatchStore } from '../src/server/store.js';
import type { Ball, BallsResponse } from '../src/shared/types.js';
import { bowlNext, newTestPool, until, Viewer, wipe, startTestServer, TEST_AUTH } from './helpers.js';

const pool = newTestPool();
let app: FastifyInstance;
let store: MatchStore;
let logged: string[];

beforeEach(async () => {
  await wipe(pool);
  logged = [];
  const stores = await openStores(pool);
  store = stores.demo;
  app = buildApp({
    stores,
    accounts: await openAccounts(pool, TEST_AUTH.jwtSecret),
    predictions: openPredictions(pool, createLimit()),
    chat: openChat(pool, createLimit(), NO_AI),
    ask: {} as Ask,
    logStream: { write: (line) => logged.push(line) },
  });
});
afterAll(() => pool.end());

const bowl = () => bowlNext(store);
const ballsAfter = async (query: string) =>
  (await app.inject(`/api/matches/demo/balls${query}`)).json<BallsResponse>().balls;

it('reports health', async () => {
  const response = await app.inject('/api/health');
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ status: 'ok' });
});

it('returns the match with exactly the fields in SPEC 3.4', async () => {
  const [match] = (await app.inject('/api/matches')).json().matches;
  expect(Object.keys(match).sort()).toEqual(
    [
      'id', 'team1', 'team2', 'status', 'venue', 'currentInnings', 'currentOver', 'score',
      'wickets', 'legalBalls', 'runRate', 'target', 'battingTeam', 'mode', 'lastSeq',
      'matchStartSeq', 'lastResult', 'overs',
    ].sort(),
  );
});

it('returns balls with exactly the fields in SPEC 3.4', async () => {
  await bowl();
  const [ball] = await ballsAfter('');
  expect(Object.keys(ball!).sort()).toEqual(
    [
      'type', 'seq', 'innings', 'over', 'ball', 'runs', 'batterRuns', 'extras', 'extrasType',
      'legalBall', 'freeHit', 'wicket', 'dismissal', 'battingTeam', 'striker', 'nonStriker',
      'bowler', 'description', 'commentary', 'commentarySource', 'result', 'emittedAt',
    ].sort(),
  );
  expect(ball!.seq).toBe(1);
  expect(new Date(ball!.emittedAt).toISOString()).toBe(ball!.emittedAt);
});

it('returns every ball after since, in blocks, across matches', async () => {
  expect(await ballsAfter('')).toEqual([]);
  const bowled: Ball[] = [];
  // Exactly two blocks of 500, then one more ball.
  for (let n = 0; n < 1000; n++) bowled.push(await bowl());
  expect(await ballsAfter('')).toEqual(bowled);
  bowled.push(await bowl());
  expect(bowled.filter((ball) => ball.result).length).toBeGreaterThanOrEqual(3);

  expect(await ballsAfter('')).toEqual(bowled);
  expect(await ballsAfter('?since=0')).toEqual(bowled);
  expect(await ballsAfter('?since=400')).toEqual(bowled.slice(400));
  expect(await ballsAfter('?since=400&limit=7')).toEqual(bowled.slice(400, 407));
  expect(await ballsAfter('?limit=1000')).toEqual(bowled.slice(0, 1000));
  expect(await ballsAfter('?since=1001')).toEqual([]);
  expect(await ballsAfter('?since=999999999')).toEqual([]);
}, 60_000);

it.each([
  'since=-1', 'since=1.5', 'since=abc', 'since=', 'since=1&since=2', 'since=99999999999999999999',
  'limit=0', 'limit=1001', 'limit=-1', 'limit=x',
])('refuses %s with 400', async (query) => {
  const response = await app.inject(`/api/matches/demo/balls?${query}`);
  expect(response.statusCode).toBe(400);
  expect(response.json().error.code).toBe('invalid_request');
});

it.each(['/api/unknown', '/api/matches/other/balls', '/api/matches/%00/balls'])(
  'gives 404 for %s',
  async (url) => {
    const response = await app.inject(url);
    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe('not_found');
  },
);

it('no longer has the temporary endpoint', async () => {
  const response = await app.inject({ method: 'POST', url: '/api/dev/next-ball' });
  expect(response.statusCode).toBe(404);
});

it('never sends or logs a seed, even when saving a match fails', async () => {
  const server = await startTestServer({
    pool, port: 0, intervalMs: 1, logStream: { write: (line) => logged.push(line) },
  });
  const viewer = new Viewer(server.port, 0);
  const seen: string[] = [];
  const get = async (path: string) => {
    const response = await fetch(`http://localhost:${server.port}${path}`);
    const body = await response.text();
    seen.push(JSON.stringify([...response.headers]) + body);
    return { status: response.status, body };
  };
  try {
    await until(() => viewer.balls.some((ball) => ball.result), 'a result');
    // This makes PostgreSQL report an error whose detail quotes the whole row, seed included.
    await pool.query(`ALTER TABLE match_cycles ADD CONSTRAINT refuse CHECK (result IS NULL) NOT VALID`);
    await until(() => logged.join('').includes('refuse'), 'the failure to be logged');
    for (const path of ['/api/health', '/api/matches', '/api/matches/demo/balls']) await get(path);
    const { rows } = await pool.query('SELECT seed FROM match_cycles');
    expect(rows.length).toBeGreaterThanOrEqual(2);

    await pool.query('ALTER TABLE match_cycles RENAME TO hidden');
    const failed = await get('/api/matches');
    await pool.query('ALTER TABLE hidden RENAME TO match_cycles');
    expect(failed.status).toBe(500);
    expect(JSON.parse(failed.body)).toEqual({
      error: { code: 'internal_error', message: 'Something went wrong.' },
    });

    const everything = [...seen, ...viewer.frames, ...logged].join('');
    expect(viewer.frames.length).toBeGreaterThan(100);
    expect(everything.toLowerCase()).not.toContain('seed');
    expect(everything.toLowerCase()).not.toContain('cycle_no');
    for (const { seed } of rows) expect(everything).not.toContain(seed);
  } finally {
    viewer.drop();
    await server.stop();
  }
}, 60_000);
