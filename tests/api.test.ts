import { afterAll, beforeEach, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/server/app.js';
import { openStore } from '../src/server/store.js';
import type { Ball, BallsResponse, NextBallResponse } from '../src/shared/types.js';
import { newTestPool, wipe } from './helpers.js';

const pool = newTestPool();
let app: FastifyInstance;
let logged: string[];

beforeEach(async () => {
  await wipe(pool);
  logged = [];
  app = buildApp({
    store: await openStore(pool),
    logStream: { write: (line) => logged.push(line) },
  });
});
afterAll(() => pool.end());

const bowl = () => app.inject({ method: 'POST', url: '/api/dev/next-ball' });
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
  for (let n = 0; n < 1000; n++) bowled.push((await bowl()).json<NextBallResponse>().ball);
  expect(await ballsAfter('')).toEqual(bowled);
  bowled.push((await bowl()).json<NextBallResponse>().ball);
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

it('never returns or logs a seed, even when saving a match fails', async () => {
  const responses = [await app.inject('/api/health'), await app.inject('/api/matches')];
  let next;
  do {
    next = await bowl();
    responses.push(next);
  } while (next.json<NextBallResponse>().ball.result === null);
  responses.push(await app.inject('/api/matches'), await app.inject('/api/matches/demo/balls'));

  // This makes PostgreSQL report an error whose detail quotes the whole row, seed included.
  await pool.query(`ALTER TABLE match_cycles ADD CONSTRAINT refuse CHECK (result IS NULL) NOT VALID`);
  do {
    next = await bowl();
    responses.push(next);
  } while (next.statusCode === 200);
  expect(next.statusCode).toBe(500);
  expect(next.json()).toEqual({
    error: { code: 'internal_error', message: 'Something went wrong.' },
  });
  expect(logged.join('')).toContain('refuse');

  const { rows } = await pool.query('SELECT seed FROM match_cycles');
  expect(rows).toHaveLength(2);
  const seen = responses.map(({ headers, body }) => JSON.stringify(headers) + body).join('') + logged.join('');
  expect(seen.toLowerCase()).not.toContain('seed');
  expect(seen.toLowerCase()).not.toContain('cycle_no');
  for (const { seed } of rows) expect(seen).not.toContain(seed);
}, 60_000);
