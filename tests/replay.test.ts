// The web app's own replay code, next to its live feed, in Node against a real server.

import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openStore, openStores, type MatchStore } from '../src/server/store.js';
import type { Ball, CommentaryEvent, Match, Scenario } from '../src/shared/types.js';
import { startFeed, type FeedState } from '../src/web/feed.js';
import { startReplay, type Replay, type ReplayOptions, type ReplayState } from '../src/web/replay.js';
import { bowlNext, newTestPool, pause, range, startHub, startTestServer, until, wipe } from './helpers.js';

const pool = newTestPool();
let store: MatchStore;
const cleanups: (() => unknown)[] = [];
/** The address of every request for balls, and of every WebSocket. */
let requests: URL[] = [];
let sockets: URL[] = [];
/** Set by a test to make requests for balls fail or wait. */
let intercept: ((url: URL) => Promise<void> | void) | null = null;

const realFetch = globalThis.fetch;
const RealSocket = globalThis.WebSocket;

beforeEach(async () => {
  await wipe(pool);
  store = await openStore(pool);
  requests = [];
  sockets = [];
  intercept = null;
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/balls')) {
      requests.push(url);
      await intercept?.(url);
    }
    return realFetch(input, init);
  };
  globalThis.WebSocket = class extends RealSocket {
    constructor(url: string | URL) {
      super(url);
      sockets.push(new URL(url));
    }
  };
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
  globalThis.fetch = realFetch;
  globalThis.WebSocket = RealSocket;
});
afterAll(() => pool.end());

function openReplay(port: number, match: Match, options: Partial<ReplayOptions> = {}) {
  const states: ReplayState[] = [];
  const player: Replay = startReplay({
    origin: `http://localhost:${port}`, match, ballMs: 5, onChange: (state) => states.push(state), ...options,
  });
  cleanups.push(player.stop);
  const now = () => states.at(-1)!;
  return {
    player, states, now,
    loaded: () => until(() => now().loading === null, 'the load to finish'),
    ended: () => until(() => now().hasStopped && now().loading === null, 'the end of the replay'),
  };
}

/** The live feed and a replay, connected as in App.tsx. */
async function openPage(port: number) {
  const live: FeedState[] = [];
  /** Every live ball that the feed passed on. */
  const received: Ball[] = [];
  let replay: ReturnType<typeof openReplay> | null = null;
  const feed = startFeed({
    origin: `http://localhost:${port}`,
    retryDelaysMs: [10, 20, 40],
    onChange: (state) => live.push(state),
    onOpen: () => replay?.player.reloadLines(),
    onBalls(balls, isStart) {
      received.push(...balls);
      if (!isStart) replay?.player.add(balls);
    },
    onCommentary: (event) => replay?.player.update(event),
  });
  cleanups.push(feed.stop);
  const now = () => live.at(-1);
  const at = (seq: number) => until(() => now()?.view?.match.lastSeq === seq, `the live feed to reach ${seq}`);
  await until(() => now()?.connection === 'live', 'the live feed');
  return {
    live, received, now, at,
    choose: (options?: Partial<ReplayOptions>) => (replay = openReplay(port, now()!.view!.match, options)),
    back: () => {
      replay?.player.stop();
      replay = null;
    },
  };
}

async function bowl(count: number, from = store): Promise<Ball[]> {
  const balls: Ball[] = [];
  for (let n = 0; n < count; n++) balls.push(await bowlNext(from));
  return balls;
}

/** Bowls until that many matches have ended, and returns the balls of each. */
async function bowlMatches(count: number, from = store): Promise<Ball[][]> {
  const matches: Ball[][] = [];
  while (matches.length < count) {
    const balls = [await bowlNext(from)];
    while (!balls.at(-1)!.result) balls.push(await bowlNext(from));
    matches.push(balls);
  }
  return matches;
}

const sum = (balls: Ball[], innings: 1 | 2) =>
  balls.filter((ball) => ball.innings === innings).reduce((total, ball) => total + ball.runs, 0);

/** Plays to the end, and checks every ball and the final score against the stored match. */
function checkPlayed(states: ReplayState[], balls: Ball[]): void {
  const own = states.filter(({ startSeq, position }) => startSeq === balls[0]!.seq && position > 0);
  const positions = own.map(({ position }) => position);
  expect([...new Set(positions)]).toEqual(range(1, balls.length));
  for (const state of own) expect(state.ball!.seq).toBe(balls[state.position - 1]!.seq);

  const { score, ball, isComplete } = own.at(-1)!;
  const stored = balls.at(-1)!.result!;
  expect(isComplete).toBe(true);
  expect(ball!.result).toBe(stored);
  expect(score).toMatchObject({ currentInnings: 2, score: sum(balls, 2), target: sum(balls, 1) + 1 });
  const wicketsLeft = 10 - score.wickets;
  const runsShort = score.target! - 1 - score.score;
  const [chasing, defending] = [score.battingTeam!, [score.team1, score.team2].find((team) => team !== score.battingTeam)!];
  const text = (count: number, unit: string) => `${count} ${unit}${count === 1 ? '' : 's'}`;
  if (runsShort < 0) expect(stored).toBe(`${chasing} won by ${text(wicketsLeft, 'wicket')}`);
  else if (runsShort === 0) expect(stored).toBe('Match tied');
  else expect(stored).toBe(`${defending} won by ${text(runsShort, 'run')}`);
}

describe('next to the live feed', () => {
  it('is paused, sped up and moved while live balls continue, and Back to Live shows the latest', async () => {
    await bowl(40);
    const server = await startTestServer({ pool, port: 0, intervalMs: 20 });
    cleanups.push(server.stop);
    const page = await openPage(server.port);
    const { player, now, loaded } = page.choose({ ballMs: 60 });
    await loaded();
    expect(now()).toMatchObject({ startSeq: 1, position: 1, isPlaying: true, speed: 1 });

    player.pause();
    const paused = now().position;
    const liveAtPause = page.received.length;
    await until(() => page.received.length > liveAtPause + 10, 'live balls');
    expect(now()).toMatchObject({ position: paused, isPlaying: false });
    expect(now().total).toBeGreaterThan(50);

    player.setSpeed(10);
    player.play();
    await until(() => now().position > paused + 5, 'the faster replay');
    player.jumpTo({ innings: 1, over: 3 });
    expect(now()).toMatchObject({ isPlaying: true, ball: { innings: 1, over: 3, ball: 1 } });
    player.pause();
    player.jumpTo({ innings: 1, over: 2 });
    const { position } = now();
    await pause(100);
    expect(now()).toMatchObject({ position, isPlaying: false, ball: { innings: 1, over: 2, ball: 1 } });

    page.back();
    const { view } = page.now()!;
    expect(view!.latest!.seq).toBe(page.received.at(-1)!.seq);
    await until(() => page.received.length > view!.latest!.seq + 5, 'more live balls');
    // One connection, never lost, and every ball once.
    expect(sockets).toHaveLength(1);
    expect(page.live.some(({ connection }) => connection === 'reconnecting')).toBe(false);
    expect(page.received.map(({ seq }) => seq)).toEqual(range(1, page.received.length));
  });

  it('leaves the live feed to recover a dropped connection by itself, from the last live seq', async () => {
    await bowl(60);
    let server = await startTestServer({ pool, port: 0, intervalMs: 20 });
    const { port } = server;
    cleanups.push(() => server.stop());
    const page = await openPage(port);
    const { player, now, loaded } = page.choose();
    await loaded();
    player.jumpTo({ innings: 1, over: 2 });
    player.pause();
    const { position } = now();

    await server.stop();
    await until(() => page.now()!.connection === 'reconnecting', 'the lost connection');
    const { lastSeq } = page.now()!.view!.match;
    // Paused or not, a replay needs no connection for the balls that it has.
    player.play();
    await until(() => now().position > position + 3, 'the replay to go on');
    player.pause();
    const pausedAt = now().position;
    sockets = [];
    await bowl(15);
    server = await startTestServer({ pool, port, intervalMs: 20 });
    await until(() => page.now()!.connection === 'live' && page.now()!.view!.match.lastSeq > lastSeq + 20, 'the feed to recover');

    for (const url of sockets) expect(url.searchParams.get('since')).toBe(String(lastSeq));
    expect(page.received.map(({ seq }) => seq)).toEqual(range(1, page.received.length));
    expect(now().position).toBe(pausedAt);
    expect(now().total).toBe(page.received.length);
  });

  it('adds live balls to the end, stops there, and leaves the next match out', async () => {
    const hub = await startHub(store);
    cleanups.push(hub.stop);
    const publish = async () => {
      const ball = await bowlNext(store);
      await hub.hub.publish('demo', ball);
      await page.at(ball.seq);
      return ball;
    };
    const page = await openPage(hub.port);
    // The match has no balls yet.
    const { player, states, now, loaded, ended } = page.choose();
    await loaded();
    expect(now()).toMatchObject({ total: 0, ball: null, isPlaying: false, hasStopped: false, error: null });
    const balls = [await publish()];
    expect(now()).toMatchObject({ position: 1, total: 1, isPlaying: false, hasStopped: true, isComplete: false });

    balls.push(await publish(), await publish());
    expect(now()).toMatchObject({ position: 1, total: 3, isPlaying: false, hasStopped: true });
    player.play();
    expect(now()).toMatchObject({ isPlaying: true, hasStopped: false });
    await ended();
    expect(now()).toMatchObject({ position: 3, total: 3, isPlaying: false, isComplete: false });

    while (!balls.at(-1)!.result) balls.push(await publish());
    await publish();
    await publish();
    expect(now()).toMatchObject({ position: 3, total: balls.length, isComplete: true });
    player.play();
    await ended();
    checkPlayed(states, balls);
    // From the end, it starts again.
    player.play();
    expect(now()).toMatchObject({ position: 1, isPlaying: true, hasStopped: false });
  }, 60_000);

  it('misses no ball that is bowled while it loads', async () => {
    await bowl(10);
    const hub = await startHub(store);
    cleanups.push(hub.stop);
    const page = await openPage(hub.port);
    // The response is read before three more balls, and arrives after them.
    let letGo = () => {};
    const held = new Promise<void>((resolve) => (letGo = resolve));
    const fetchNow = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const response = await fetchNow(input, init);
      if (String(input).includes('/balls')) await held;
      return response;
    };
    const { now, loaded } = page.choose();
    await until(() => requests.length === 2, 'the request');
    await pause(50);
    for (const ball of await bowl(3)) await hub.hub.publish('demo', ball);
    await page.at(13);
    expect(now()).toMatchObject({ loading: 'match', total: 0 });
    letGo();
    await loaded();
    expect(now().total).toBe(13);
  });
});

describe('whole matches', () => {
  it('goes back to seq 1 one match at a time, with small requests, and each score equals the stored result', async () => {
    const matches = await bowlMatches(4);
    await bowl(7);
    const hub = await startHub(store);
    cleanups.push(hub.stop);
    const { rows } = await pool.query(`SELECT result FROM match_cycles WHERE result IS NOT NULL ORDER BY cycle_no`);
    expect(rows.map(({ result }) => result)).toEqual(matches.map((balls) => balls.at(-1)!.result));

    const { player, states, now, ended } = openReplay(hub.port, await store.getMatch(), { ballMs: 0.5 });
    await ended();
    expect(now()).toMatchObject({ total: 7, isComplete: false, canGoEarlier: true });
    for (const balls of [...matches].reverse()) {
      requests = [];
      player.earlier();
      expect(now().loading).toBe('earlier');
      await until(() => now().loading === null, 'the earlier match');
      expect(now()).toMatchObject({ startSeq: balls[0]!.seq, total: balls.length, speed: 1 });
      // A match has fewer balls than one request returns.
      expect(requests).toHaveLength(1);
      await ended();
      checkPlayed(states, balls);
      for (const url of requests) {
        expect(Number(url.searchParams.get('limit'))).toBeGreaterThan(0);
        expect(Number(url.searchParams.get('limit'))).toBeLessThanOrEqual(300);
        expect(url.searchParams.get('since')).not.toBeNull();
      }
    }
    expect(now()).toMatchObject({ startSeq: 1, canGoEarlier: false });
    requests = [];
    player.earlier();
    expect(requests).toEqual([]);
  }, 60_000);

  it('finds the same matches when each takes several requests', async () => {
    const matches = await bowlMatches(2);
    await bowl(45);
    const hub = await startHub(store);
    cleanups.push(hub.stop);
    const { player, now, loaded } = openReplay(hub.port, await store.getMatch(), { pageSize: 20 });
    await loaded();
    expect(now().total).toBe(45);
    for (const balls of [...matches].reverse()) {
      player.earlier();
      await loaded();
      expect(now()).toMatchObject({ startSeq: balls[0]!.seq, total: balls.length, isComplete: true });
    }
    for (const url of requests) expect(Number(url.searchParams.get('limit'))).toBeLessThanOrEqual(20);
  });

  it('plays a finished match from the list, loading only its balls, at most 300 at a time', async () => {
    const matches = await bowlMatches(4);
    await bowl(9);
    const hub = await startHub(store);
    cleanups.push(hub.stop);
    const listed = await store.getFinished();
    expect(listed.map(({ matchStartSeq }) => matchStartSeq)).toEqual(matches.map((balls) => balls[0]!.seq).reverse());
    const { player, states, now, loaded, ended } = openReplay(hub.port, await store.getMatch(), { ballMs: 0.5 });
    await ended();
    // Not the newest first, so nothing depends on the order.
    for (const index of [2, 0, 3, 1]) {
      const balls = matches[3 - index]!;
      requests = [];
      player.choose(listed[index]!);
      expect(now()).toMatchObject({ loading: 'chosen' });
      // A second choice waits for the first one.
      player.choose(listed[0]!);
      await loaded();
      expect(now()).toMatchObject({ startSeq: balls[0]!.seq, total: balls.length, isComplete: true, isPlaying: true });
      expect(requests.map(({ search }) => search)).toEqual([`?since=${balls[0]!.seq - 1}&limit=${balls.length}`]);
      await ended();
      checkPlayed(states, balls);
    }
    // The match before it still follows from "Earlier match".
    player.earlier();
    await loaded();
    expect(now().startSeq).toBe(matches[1]![0]!.seq);

    const small = openReplay(hub.port, await store.getMatch(), { pageSize: 50 });
    await small.loaded();
    requests = [];
    small.player.choose(listed[1]!);
    await small.loaded();
    const { matchStartSeq, lastSeq } = listed[1]!;
    expect(small.now().total).toBe(lastSeq - matchStartSeq + 1);
    const asked = requests.map(({ searchParams }) => Number(searchParams.get('limit')));
    expect(Math.max(...asked)).toBe(50);
    expect(asked.reduce((total, limit) => total + limit, 0)).toBe(lastSeq - matchStartSeq + 1);
  }, 60_000);

  it('jumps to every over of both innings, the last ones included, with the score at that ball', async () => {
    const [balls] = await bowlMatches(1);
    const hub = await startHub(store);
    cleanups.push(hub.stop);
    const { player, now, loaded } = openReplay(hub.port, await store.getMatch());
    await loaded();
    player.earlier();
    await loaded();
    player.pause();
    for (const innings of [1, 2] as const) {
      const own = balls!.filter((ball) => ball.innings === innings);
      const overs = now().overs.filter((each) => each.innings === innings);
      expect(overs.map(({ over }) => over)).toEqual(range(1, own.at(-1)!.over));
      for (const { over } of overs) {
        player.jumpTo({ innings, over });
        const first = balls!.find((ball) => ball.innings === innings && ball.over === over)!;
        expect(now().ball).toEqual(first);
        // The match's very last ball may be that over's first.
        if (!first.result) expect(now().hasStopped).toBe(false);
        if (over < overs.length) {
          expect(now().score.score).toBe(own.filter(({ seq }) => seq <= first.seq).reduce((total, ball) => total + ball.runs, 0));
        }
      }
      // Playing the last over on ends in the next innings, or at the end of the match.
      player.play();
      await until(() => now().ball!.innings > innings || now().hasStopped, 'the end of the innings');
      player.pause();
    }
    expect(now()).toMatchObject({ position: balls!.length, hasStopped: true, ball: { result: balls!.at(-1)!.result } });
  });

  it.each<[Scenario, string]>([['tie', '1'], ['all_out', '2'], ['extras', '3']])('scores a stored %s match as the server did', async (scenario, seed) => {
    const { sandbox } = await openStores(pool);
    await sandbox.start({ scenario, seed });
    const balls = (await bowlMatches(1, sandbox))[0]!;
    const app = await startTestServer({ pool, port: 0, intervalMs: 3000 });
    cleanups.push(app.stop);
    const { states, ended } = openReplay(app.port, await sandbox.getMatch(), { ballMs: 0.5 });
    await ended();
    checkPlayed(states, balls);
  });
});

describe('when loading fails', () => {
  it('says so, and gets everything after a retry', async () => {
    await bowl(10);
    const hub = await startHub(store);
    cleanups.push(hub.stop);
    const page = await openPage(hub.port);
    intercept = () => Promise.reject(new Error('offline'));
    const { player, now, loaded } = page.choose({ pageSize: 4 });
    await loaded();
    expect(now()).toMatchObject({ error: 'Could not reach the server.', total: 0, canGoEarlier: false });
    const ball = await bowlNext(store);
    await hub.hub.publish('demo', ball);
    await page.at(ball.seq);
    expect(now()).toMatchObject({ error: 'Could not reach the server.', total: 0 });
    // The second attempt gets one page only.
    let count = 0;
    intercept = () => (++count === 2 ? Promise.reject(new Error('offline')) : undefined);
    player.retry();
    await loaded();
    expect(now()).toMatchObject({ error: 'Could not reach the server.', position: 0, total: 4, isPlaying: false });
    player.retry();
    await loaded();
    expect(now()).toMatchObject({ error: null, position: 1, total: 11, isPlaying: true });
  });

  it('keeps the current replay if the earlier match does not load', async () => {
    const [balls] = await bowlMatches(1);
    await bowl(5);
    const hub = await startHub(store);
    cleanups.push(hub.stop);
    const { player, now, loaded, ended } = openReplay(hub.port, await store.getMatch());
    await ended();
    intercept = () => Promise.reject(new Error('offline'));
    player.earlier();
    await loaded();
    expect(now()).toMatchObject({ error: 'Could not reach the server.', startSeq: balls!.length + 1, total: 5, canGoEarlier: true });
    intercept = null;
    player.retry();
    await loaded();
    expect(now()).toMatchObject({ error: null, startSeq: 1, total: balls!.length });
  });

  it('keeps the current replay if a chosen match does not load, and retries that one', async () => {
    const matches = await bowlMatches(2);
    await bowl(5);
    const hub = await startHub(store);
    cleanups.push(hub.stop);
    const { player, now, loaded, ended } = openReplay(hub.port, await store.getMatch());
    await ended();
    const { startSeq } = now();
    intercept = () => Promise.reject(new Error('offline'));
    player.choose((await store.getFinished())[1]!);
    await loaded();
    expect(now()).toMatchObject({ error: 'Could not reach the server.', startSeq, total: 5 });
    // Live balls still join it.
    player.add([await bowlNext(store)]);
    expect(now().total).toBe(6);
    intercept = null;
    player.retry();
    await loaded();
    expect(now()).toMatchObject({ error: null, startSeq: 1, total: matches[0]!.length });
  });

  it('shows nothing more once it is closed', async () => {
    await bowl(5);
    const hub = await startHub(store);
    cleanups.push(hub.stop);
    const { player, states } = openReplay(hub.port, await store.getMatch());
    player.stop();
    const before = states.length;
    await pause(100);
    expect(states).toHaveLength(before);
  });
});

describe('commentary', () => {
  const line = (seq: number, commentary: string, commentarySource: 'ai' | 'fallback'): CommentaryEvent =>
    ({ type: 'commentary', seq, commentary, commentarySource });

  it('has the stored lines, new ones, and those sent while disconnected', async () => {
    await bowl(8);
    await pool.query(`UPDATE balls SET commentary = 'Stored ' || seq, commentary_source = CASE WHEN seq = 1 THEN 'ai' ELSE 'fallback' END WHERE seq <= 2`);
    const hub = await startHub(store);
    cleanups.push(hub.stop);
    const page = await openPage(hub.port);
    const { player, now, ended } = page.choose();
    await ended();
    const shown = (seq: number) => now().recent.find((ball) => ball.seq === seq);
    expect(shown(1)).toMatchObject({ commentary: 'Stored 1', commentarySource: 'ai' });
    expect(shown(2)).toMatchObject({ commentary: 'Stored 2', commentarySource: 'fallback' });
    expect(shown(3)!.commentary).toBeNull();

    await hub.hub.publishCommentary('demo', [line(3, 'Now', 'fallback'), line(1, 'Not this', 'fallback'), line(2, 'Better', 'ai')]);
    await until(() => shown(2)!.commentary === 'Better', 'the live lines');
    expect(shown(1)!.commentary).toBe('Stored 1');
    expect(shown(3)).toMatchObject({ commentary: 'Now', commentarySource: 'fallback' });

    await pool.query(`UPDATE balls SET commentary = 'Missed', commentary_source = 'ai' WHERE seq = 5`);
    player.reloadLines();
    await until(() => shown(5)!.commentary === 'Missed', 'the missed line');
    expect(requests.at(-1)!.search).toBe('?since=3&limit=300');
  });
});
