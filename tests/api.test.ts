import { expect, it } from 'vitest';
import { buildApp } from '../src/server/app.js';
import type { NextBallResponse } from '../src/shared/types.js';

const SEED = 'secret-test-seed-5f2c9a';

it('reports health', async () => {
  const response = await buildApp({ seed: SEED }).inject('/api/health');
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({ status: 'ok' });
});

it('returns the demo match before the first ball', async () => {
  const response = await buildApp({ seed: SEED }).inject('/api/matches');
  expect(response.json()).toEqual({
    matches: [
      {
        id: 'demo',
        team1: 'Harbour Kites',
        team2: 'Granite Foxes',
        status: 'live',
        venue: 'Saltmarsh Oval',
        currentInnings: 1,
        currentOver: 0,
        score: 0,
        wickets: 0,
        legalBalls: 0,
        runRate: 0,
        target: null,
        battingTeam: 'Harbour Kites',
        mode: 'simulation',
        lastSeq: 0,
        matchStartSeq: 1,
        lastResult: null,
        overs: '0.0',
      },
    ],
  });
});

it('plays an innings, then returns 409, without revealing the seed', async () => {
  const app = buildApp({ seed: SEED });
  const responses = [await app.inject('/api/health'), await app.inject('/api/matches')];
  let score = 0;
  let seq = 0;
  let response = await app.inject({ method: 'POST', url: '/api/dev/next-ball' });

  while (response.statusCode === 200) {
    responses.push(response);
    const { ball, match } = response.json<NextBallResponse>();
    score += ball.runs;
    seq += 1;
    expect(ball.seq).toBe(seq);
    expect(match).toMatchObject({ score, lastSeq: seq, currentOver: ball.over });
    expect(ball).toMatchObject({ commentary: null, commentarySource: null, result: null });
    expect(new Date(ball.emittedAt).toISOString()).toBe(ball.emittedAt);
    response = await app.inject({ method: 'POST', url: '/api/dev/next-ball' });
  }

  expect(seq).toBeGreaterThan(0);
  expect(response.statusCode).toBe(409);
  expect(response.json()).toEqual({
    error: { code: 'innings_over', message: 'The innings is over.' },
  });

  const after = await app.inject('/api/matches');
  expect(after.json().matches[0]).toMatchObject({ score, lastSeq: seq });

  responses.push(response, after, await app.inject('/api/unknown'));
  for (const { headers, body } of responses) {
    const sent = JSON.stringify(headers) + body;
    expect(sent).not.toContain(SEED);
    expect(sent.toLowerCase()).not.toContain('seed');
  }
});

it('uses the SPEC error format for an unknown path', async () => {
  const response = await buildApp({ seed: SEED }).inject('/api/unknown');
  expect(response.statusCode).toBe(404);
  expect(response.json().error.code).toBe('not_found');
});
