// The web app's own feed and results code, run in Node against a real server. Node has no
// localStorage, so the login is kept only in memory, as in a browser that blocks storage.

import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { RunningServer } from '../src/server/server.js';
import { openStore, type MatchStore } from '../src/server/store.js';
import { openOver, pointsFor } from '../src/shared/predictions.js';
import type { Ball, LeaderboardResponse, PredictionsResponse } from '../src/shared/types.js';
import { savePrediction } from '../src/web/api.js';
import { startFeed, type Feed, type FeedState } from '../src/web/feed.js';
import { startResults, type Results, type ResultsState } from '../src/web/results.js';
import { clearSession, saveSession } from '../src/web/session.js';
import { addFans, bowlNext, newTestPool, pause, startTestServer, until, wipe, type Fan } from './helpers.js';

const pool = newTestPool();
let store: MatchStore;
let server: RunningServer | null = null;
const running: { stop(): void }[] = [];

const logIn = ({ id, name, token }: Fan) =>
  saveSession({ token, user: { id, name, email: 'fan@example.com', role: 'fan' } });

beforeEach(async () => {
  await wipe(pool);
  store = await openStore(pool);
});
afterEach(async () => {
  for (const each of running.splice(0)) each.stop();
  clearSession();
  vi.unstubAllGlobals();
  await server?.stop();
  server = null;
});
afterAll(() => pool.end());

/** Connected as in App.tsx. */
function openPage(port: number) {
  const origin = `http://localhost:${port}`;
  let feedState: FeedState | null = null;
  const states: ResultsState[] = [];
  let results: Results | null = null;
  let overs = 0;
  const feed: Feed = startFeed({
    origin,
    retryDelaysMs: [20, 40],
    onChange: (state) => (feedState = state),
    onConnected() {
      if (results) results.reload();
      else {
        results = startResults({
          origin, matchId: 'demo', spreadMs: 50, retryDelaysMs: [20, 40], onChange: (state) => states.push(state),
        });
        running.push(results);
      }
    },
    onOverEnd() {
      overs++;
      results?.reloadSoon();
    },
  });
  running.push(feed);
  return {
    origin,
    states,
    results: () => results!,
    feed: () => feedState,
    overs: () => overs,
    now: () => states.at(-1),
    live: () => until(() => feedState?.connection === 'live' && Boolean(states.at(-1)?.leaderboard), 'the page'),
  };
}

const board = async (origin: string) =>
  ((await (await fetch(`${origin}/api/matches/demo/leaderboard`)).json()) as LeaderboardResponse).leaderboard;

it('shows points and the leaderboard when the over ends, and sends the token only where it is needed', async () => {
  const requests: { url: string; authorization: string | undefined }[] = [];
  const realFetch = fetch;
  vi.stubGlobal('fetch', (input: URL, init?: RequestInit) => {
    requests.push({ url: String(input), authorization: (init?.headers as Record<string, string>)?.Authorization });
    return realFetch(input, init);
  });
  server = await startTestServer({ pool, port: 0, intervalMs: 60 });
  const page = openPage(server.port);
  await page.live();
  expect(page.now()!.mine).toBeNull();
  const [asha, ravi] = await addFans(pool, 'Asha', 'Ravi');
  logIn(asha!);
  await until(() => page.now()!.mine !== null, 'the predictions after login');
  expect(page.now()!.mine!.predictions).toEqual([]);

  const open = openOver(await store.getMatch())!;
  const saved = await savePrediction(page.origin, 'demo', { ...open, bucket: '6-10' });
  page.results().add(saved);
  expect(page.now()!.mine!.predictions).toEqual([saved]);
  await until(() => page.now()!.mine!.predictions[0]!.status !== 'pending', 'the points');
  await until(() => page.now()!.leaderboard!.length === 1, 'the leaderboard');
  expect(page.now()!.leaderboard).toEqual(await board(page.origin));

  // Another fan logs in: nothing of the first one's may remain.
  const count = page.states.length;
  logIn(ravi!);
  await until(() => page.now()!.mine !== null, "the other fan's predictions");
  expect(page.states.slice(count).every(({ mine }) => !mine || mine.predictions.length === 0)).toBe(true);
  clearSession();
  expect(page.now()!.mine).toBeNull();

  for (const { url, authorization } of requests) {
    const needsLogin = url.endsWith('/predictions');
    expect(authorization !== undefined, url).toBe(needsLogin);
    if (needsLogin) expect(authorization).toMatch(/^Bearer /);
  }
}, 30_000);

it('recovers a result that it missed while disconnected', async () => {
  server = await startTestServer({ pool, port: 0, intervalMs: 3000 });
  const { port } = server;
  const [asha] = await addFans(pool, 'Asha');
  logIn(asha!);
  const page = openPage(port);
  await page.live();
  const open = openOver(await store.getMatch())!;
  page.results().add(await savePrediction(page.origin, 'demo', { ...open, bucket: '0-5' }));
  await server.stop();
  await until(() => page.feed()!.connection === 'reconnecting', 'the lost connection');

  // The whole over is bowled while the page can't hear anything.
  const balls: Ball[] = [];
  while (balls.filter((ball) => ball.over === open.over).length === 0 || balls.at(-1)!.over === open.over) {
    balls.push(await bowlNext(store));
  }
  expect(page.now()!.mine!.predictions[0]!.status).toBe('pending');
  server = await startTestServer({ pool, port, intervalMs: 3000 });
  await until(() => page.now()!.mine?.predictions[0]?.status === 'scored', 'the missed result');
  const runs = balls.filter((ball) => ball.over === open.over).reduce((sum, ball) => sum + ball.runs, 0);
  expect(page.now()!.mine!.predictions[0]!.points).toBe(pointsFor('0-5', runs));
  await until(() => page.now()!.leaderboard?.length === 1 && page.now()!.leaderboardError === null, 'the leaderboard');
  expect(page.now()!.leaderboard).toEqual(await board(page.origin));
}, 30_000);

it('notices every over that ends, even when only the ball arrives', async () => {
  server = await startTestServer({ pool, port: 0, intervalMs: 3000 });
  const { port } = server;
  const page = openPage(port);
  await page.live();
  await server.stop();
  await until(() => page.feed()!.connection === 'reconnecting', 'the lost connection');
  // Two innings changes. These balls arrive as history, which has no over_result.
  const before = page.overs();
  let ended = 0;
  for (let results = 0; results < 1; ) {
    const ball = await bowlNext(store);
    const { currentInnings, currentOver, legalBalls } = await store.getMatch();
    if (ball.result) results++;
    if (ball.result || currentInnings !== ball.innings || legalBalls === currentOver * 6) ended++;
  }
  server = await startTestServer({ pool, port, intervalMs: 3000 });
  const { seq } = await store.getLast();
  await until(() => page.feed()!.view!.match.lastSeq >= seq, 'the missed balls');
  expect(page.overs() - before).toBe(ended);
}, 30_000);

it('spreads the reloads after an over, and shares one between a ball and its result', async () => {
  let loads = 0;
  vi.stubGlobal('fetch', async () => {
    loads++;
    return Response.json({ matchId: 'demo', leaderboard: [] });
  });
  const delays: number[] = [];
  for (let n = 0; n < 20; n++) {
    const results = startResults({ origin: 'http://x', matchId: 'demo', spreadMs: 200, onChange: () => {} });
    running.push(results);
    await pause(1);
    const [from, started] = [loads, Date.now()];
    results.reloadSoon();
    results.reloadSoon();
    await until(() => loads > from, 'the reload', 1000);
    delays.push(Date.now() - started);
    await pause(5);
    expect(loads).toBe(from + 1);
    results.stop();
  }
  expect(Math.max(...delays) - Math.min(...delays)).toBeGreaterThan(80);
  expect(Math.max(...delays)).toBeLessThan(300);
});

it('tries again after a failure, and an older answer never replaces a newer one', async () => {
  const [asha] = await addFans(pool, 'Asha');
  const answers: ((value: Response) => void)[] = [];
  vi.stubGlobal('fetch', (url: URL) =>
    url.pathname.endsWith('/leaderboard')
      ? Promise.resolve(Response.json({ matchId: 'demo', leaderboard: [] }))
      : new Promise((resolve) => answers.push(resolve)));
  logIn(asha!);
  let state: ResultsState | undefined;
  const results = startResults({ origin: 'http://x', matchId: 'demo', retryDelaysMs: [10], onChange: (now) => (state = now) });
  running.push(results);
  const reply = (seq: number) => Response.json({ currentMatchStartSeq: seq, predictions: [] } satisfies PredictionsResponse);
  results.reload();
  answers[1]!(reply(2));
  await until(() => state?.mine != null, 'the newer answer');
  answers[0]!(reply(1));
  await pause(10);
  expect(state!.mine!.currentMatchStartSeq).toBe(2);

  results.reload();
  answers[2]!(Response.json({ error: { code: 'internal_error', message: 'Broken.' } }, { status: 500 }));
  await until(() => state!.mineError !== null, 'the error');
  expect(state).toMatchObject({ mineError: 'Broken. Trying again…', mine: { currentMatchStartSeq: 2 } });
  await until(() => answers.length === 4, 'another try');
  answers[3]!(reply(3));
  await until(() => state!.mine!.currentMatchStartSeq === 3, 'the recovery');
  expect(state!.mineError).toBeNull();
});
