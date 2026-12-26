// The predictions API for tests, without a timer: they decide when each ball is bowled.

import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { expect } from 'vitest';
import { openAccounts } from '../src/server/accounts.js';
import { buildApp } from '../src/server/app.js';
import { NO_AI } from '../src/server/ai.js';
import type { Ask } from '../src/server/ask.js';
import { openChat } from '../src/server/chat.js';
import { createLimit } from '../src/server/limit.js';
import { openPredictions } from '../src/server/predictions.js';
import { openStores, type MatchStores } from '../src/server/store.js';
import { openOver } from '../src/shared/predictions.js';
import type { Ball, LeaderboardEntry, MatchId, PredictionsResponse } from '../src/shared/types.js';
import { bowlNext, TEST_AUTH, type Fan } from './helpers.js';

export let stores: MatchStores;
export let app: FastifyInstance;

export async function openApi(pool: pg.Pool): Promise<void> {
  stores = await openStores(pool);
  app = buildApp({
    stores,
    accounts: await openAccounts(pool, TEST_AUTH.jwtSecret),
    predictions: openPredictions(pool, createLimit()),
    chat: openChat(pool, createLimit(), NO_AI),
    ask: {} as Ask,
  });
}

export const send = (fan: Fan | null, payload: unknown, id = 'demo') =>
  app.inject({
    method: 'POST', url: `/api/matches/${id}/predictions`, payload: payload as object,
    headers: fan ? { authorization: `Bearer ${fan.token}` } : {},
  });
export const read = (fan: Fan | null, query = '', id = 'demo') =>
  app.inject({
    url: `/api/matches/${id}/predictions${query}`,
    headers: fan ? { authorization: `Bearer ${fan.token}` } : {},
  });
export const mine = async (fan: Fan, query = '', id = 'demo') =>
  (await read(fan, query, id)).json<PredictionsResponse>();
export const leaderboard = async (id = 'demo') =>
  (await app.inject(`/api/matches/${id}/leaderboard`)).json().leaderboard as LeaderboardEntry[];
export const nextOver = async (id: MatchId = 'demo') => openOver(await stores[id].getMatch())!;

export type Response = Awaited<ReturnType<typeof send>>;
export function expectError(response: Response, status: number, code: string) {
  expect(response.statusCode).toBe(status);
  expect(response.json()).toEqual({ error: { code, message: expect.any(String) } });
}

/** Bowls until the condition holds, or a match ends. */
export async function bowlUntil(done: (ball: Ball) => boolean, id: MatchId = 'demo'): Promise<Ball> {
  for (;;) {
    const ball = await bowlNext(stores[id]);
    if (done(ball) || ball.result) return ball;
  }
}
/** Bowls until this over has started. */
export const reach = (innings: number, over: number, id: MatchId = 'demo') =>
  bowlUntil((ball) => ball.innings === innings && ball.over === over, id);
