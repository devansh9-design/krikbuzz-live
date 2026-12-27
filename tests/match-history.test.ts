// GET /api/matches/:id/history against the stored balls (SPEC 3.3).

import { afterAll, beforeEach, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Accounts } from '../src/server/accounts.js';
import { buildApp } from '../src/server/app.js';
import type { Ask } from '../src/server/ask.js';
import type { Chat } from '../src/server/chat.js';
import { createLimit } from '../src/server/limit.js';
import type { Predictions } from '../src/server/predictions.js';
import { openStores, type MatchStores } from '../src/server/store.js';
import type { Ball, FinishedMatch, MatchHistoryResponse, Scenario } from '../src/shared/types.js';
import { bowlNext, newTestPool, wipe } from './helpers.js';

const pool = newTestPool();
let stores: MatchStores;
let app: FastifyInstance;
/** How many tasks have gone through the shared limit. */
let limited = 0;

beforeEach(async () => {
  await wipe(pool);
  stores = await openStores(pool);
  const limit = createLimit();
  app = buildApp({
    stores, accounts: {} as Accounts, predictions: {} as Predictions, chat: {} as Chat, ask: {} as Ask,
    limit: (task, kind) => {
      limited++;
      return limit(task, kind);
    },
  });
});
afterAll(() => pool.end());

const history = async (id = 'demo') => (await app.inject(`/api/matches/${id}/history`)).json<MatchHistoryResponse>().matches;

async function bowlMatch(id: 'demo' | 'sandbox' = 'demo'): Promise<Ball[]> {
  const balls: Ball[] = [];
  do balls.push(await bowlNext(stores[id]));
  while (!balls.at(-1)!.result);
  return balls;
}

/** Counted from the balls as they were bowled, not by the query. */
function expected(balls: Ball[], venue: string, teams: [string, string]): FinishedMatch {
  const innings = ([1, 2] as const).map((number) => {
    const own = balls.filter((ball) => ball.innings === number);
    const legal = own.filter((ball) => ball.legalBall).length;
    return {
      team: own[0]!.battingTeam,
      score: own.reduce((total, ball) => total + ball.runs, 0),
      wickets: own.filter((ball) => ball.wicket).length,
      overs: `${Math.floor(legal / 6)}.${legal % 6}`,
    };
  }) as FinishedMatch['innings'];
  const last = balls.at(-1)!;
  return {
    matchStartSeq: balls[0]!.seq, lastSeq: last.seq, team1: teams[0], team2: teams[1], innings,
    result: last.result!, venue, endedAt: last.emittedAt,
  };
}

async function playMatches(count: number): Promise<FinishedMatch[]> {
  const played: FinishedMatch[] = [];
  for (let n = 0; n < count; n++) {
    const { team1, team2, venue } = await stores.demo.getMatch();
    played.push(expected(await bowlMatch(), venue!, [team1!, team2!]));
  }
  return played.reverse();
}

it('has no matches at first, then all of them while there are fewer than 20, never the current one', async () => {
  expect(await history()).toEqual([]);
  expect(await history('sandbox')).toEqual([]);
  const played = await playMatches(3);
  expect(await history()).toEqual(played);
  for (let ball = 0; ball < 130; ball++) await bowlNext(stores.demo);
  expect(await history()).toEqual(played);
});

it('has the last 20 of 23, newest first', async () => {
  const played = await playMatches(23);
  const found = await history();
  expect(found).toHaveLength(20);
  expect(found).toEqual(played.slice(0, 20));
}, 60_000);

it.each<[Scenario, string]>([['tie', '1'], ['all_out', '2'], ['extras', '3']])('has a stored %s match in sandbox, where no match follows', async (scenario, seed) => {
  await stores.sandbox.start({ scenario, seed });
  const { team1, team2, venue } = await stores.sandbox.getMatch();
  const match = expected(await bowlMatch('sandbox'), venue!, [team1!, team2!]);
  expect(await history('sandbox')).toEqual([match]);
  if (scenario === 'tie') {
    expect(match.result).toBe('Match tied');
    expect(match.innings[0].score).toBe(match.innings[1].score);
  }
  if (scenario === 'all_out') expect(match.innings.some(({ wickets }) => wickets === 10)).toBe(true);
  expect(await history()).toEqual([]);
});

it('is public, uses the shared limit once, and never shows the seed or the number of the match', async () => {
  await playMatches(1);
  limited = 0;
  const response = await app.inject('/api/matches/demo/history');
  expect(response.statusCode).toBe(200);
  expect(limited).toBe(1);
  const [match] = response.json().matches;
  expect(Object.keys(match).sort()).toEqual(
    ['matchStartSeq', 'lastSeq', 'team1', 'team2', 'innings', 'result', 'venue', 'endedAt'].sort());
  for (const innings of match.innings) expect(Object.keys(innings).sort()).toEqual(['overs', 'score', 'team', 'wickets']);
  const { rows } = await pool.query(`SELECT seed FROM match_cycles WHERE match_id = 'demo'`);
  for (const { seed } of rows) expect(response.body).not.toContain(String(seed));
  expect(response.body).not.toMatch(/seed|cycle|scenario|toss/i);

  expect((await app.inject('/api/matches/other/history')).statusCode).toBe(404);
  expect((await app.inject({ method: 'POST', url: '/api/matches/demo/history' })).statusCode).toBe(404);
});
