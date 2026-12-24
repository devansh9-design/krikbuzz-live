// The web app's own feed code, run in Node against a real server.

import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeEach, expect, it } from 'vitest';
import { WebSocketServer, type WebSocket as ServerSocket } from 'ws';
import { startServer } from '../src/server/server.js';
import { openStore, type MatchStore } from '../src/server/store.js';
import type { Ball, Match, MatchesResponse } from '../src/shared/types.js';
import { startFeed, type Feed, type FeedState } from '../src/web/feed.js';
import { bowlNext, newTestPool, pause, startHub, until, wipe } from './helpers.js';

const pool = newTestPool();
let store: MatchStore;
const feeds: Feed[] = [];
const cleanups: (() => Promise<unknown> | unknown)[] = [];

beforeEach(async () => {
  await wipe(pool);
  store = await openStore(pool);
});
afterEach(async () => {
  for (const feed of feeds.splice(0)) feed.stop();
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
afterAll(() => pool.end());

function open(port: number, retryDelaysMs = [10, 20, 40]) {
  const states: FeedState[] = [];
  const feed = startFeed({
    origin: `http://localhost:${port}`,
    retryDelaysMs,
    onChange: (state) => states.push(state),
  });
  feeds.push(feed);
  const now = () => states.at(-1);
  return {
    states,
    now,
    match: () => now()?.view?.match,
    live: () => until(() => now()?.connection === 'live', 'the feed to be live'),
    at: (seq: number) =>
      until(() => {
        const view = now()?.view;
        // After a result, also wait for the next match's details.
        return view?.match.lastSeq === seq && (!view.latest?.result || view.match.matchStartSeq === seq + 1);
      }, `the feed to reach ${seq}`),
  };
}

const getMatch = async (port: number): Promise<Match> => {
  const response = await fetch(`http://localhost:${port}/api/matches`);
  return ((await response.json()) as MatchesResponse).matches[0]!;
};

it('shows exactly what GET /api/matches says after every ball of three matches', async () => {
  const server = await startHub(store);
  cleanups.push(server.stop);
  const feed = open(server.port);
  await feed.live();
  expect(feed.match()).toEqual(await getMatch(server.port));

  let results = 0;
  while (results < 3) {
    const stateCount = feed.states.length;
    const before = feed.match()!;
    const ball = await bowlNext(store);
    server.hub.publish(ball);
    await feed.at(ball.seq);
    expect(feed.match()).toEqual(await getMatch(server.port));
    expect(feed.now()!.view!.latest).toEqual(ball);
    if (ball.result) {
      results++;
      // The final score and the result were shown together first.
      const final = feed.states[stateCount]!.view!;
      expect(final.latest!.result).toBe(ball.result);
      expect(final.match).toMatchObject({
        matchStartSeq: before.matchStartSeq, currentInnings: 2, score: before.score + ball.runs,
      });
    } else {
      const { over } = feed.now()!.view!;
      const stored = await store.getBalls(ball.seq - over.length, 100);
      expect(over).toEqual(stored);
      expect(new Set(over.map((each) => `${each.innings}:${each.over}`)).size).toBe(1);
    }
  }
}, 60_000);

it('opens in the middle of a match with its score, and goes live without a gap', async () => {
  for (let n = 0; n < 200; n++) await bowlNext(store);
  const server = await startServer({ pool, port: 0, intervalMs: 5 });
  cleanups.push(server.stop);
  const several = Array.from({ length: 5 }, () => open(server.port));
  await Promise.all(several.map((feed) => feed.live()));
  await pause(300);
  for (const feed of several) {
    const seqs = feed.states.flatMap(({ view }) => (view ? [view.match.lastSeq] : []));
    for (const [index, seq] of seqs.entries()) {
      if (index > 0) expect(seq - seqs[index - 1]!).toBeLessThanOrEqual(1);
    }
    expect(feed.states.some(({ connection }) => connection === 'reconnecting')).toBe(false);
  }
}, 30_000);

it('keeps the score while the server is down, then catches up across a match change', async () => {
  let server = await startServer({ pool, port: 0, intervalMs: 5 });
  const { port } = server;
  cleanups.push(() => server.stop());
  const feed = open(port);
  await feed.live();
  for (let restarts = 0; restarts < 3; restarts++) {
    await until(() => feed.match()!.score > 0, 'a score');
    await server.stop();
    await until(() => feed.now()!.connection === 'reconnecting', 'the lost connection');
    // If the last ball ended a match, a reply with the next one may still be on its way.
    await pause(50);
    const { score, lastSeq } = feed.match()!;
    // Balls that this client can only get by catching up, through at least one match end.
    let ended = false;
    for (let n = 0; n < 40 || !ended; n++) ended = (await bowlNext(store)).result !== null || ended;
    expect(feed.match()).toMatchObject({ score, lastSeq });
    server = await startServer({ pool, port, intervalMs: 5 });
    await until(() => feed.now()!.connection === 'live', 'the connection to return');
  }
  await server.stop();
  // Its first ball isn't due for 3 s, so the client can be compared with a still score.
  server = await startServer({ pool, port, intervalMs: 3000 });
  const { seq } = await store.getLast();
  await feed.at(seq);
  expect(feed.match()).toEqual(await store.getMatch());
}, 60_000);

/** A server that sends what the test tells it to, right or wrong. */
async function scripted(script: (socket: ServerSocket, since: number, connection: number) => void) {
  const match = await store.getMatch();
  const balls: Ball[] = [];
  const times: number[] = [];
  const sinces: number[] = [];
  let refuse = false;
  const server = http.createServer((request, response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(request.url === '/api/matches' ? { matches: [match] } : { balls }));
  });
  const sockets = new WebSocketServer({ noServer: true });
  server.on('upgrade', (request, socket, head) => {
    times.push(Date.now());
    if (refuse) return socket.destroy();
    sockets.handleUpgrade(request, socket, head, (client) => {
      const since = Number(new URL(request.url!, 'http://x').searchParams.get('since'));
      sinces.push(since);
      script(client, since, sinces.length);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, 'localhost', resolve));
  cleanups.push(() => {
    for (const client of sockets.clients) client.terminate();
    server.closeAllConnections();
    server.close();
  });
  return {
    port: (server.address() as AddressInfo).port, match, balls, times, sinces,
    refuse: () => {
      refuse = true;
      for (const client of sockets.clients) client.terminate();
    },
  };
}

const fakeBall = (template: Ball, seq: number) => JSON.stringify({ ...template, seq });

it.each([
  ['skipped', [1, 2, 4]],
  ['repeated', [1, 2, 2]],
  ['older', [1, 2, 1]],
])('discards a %s ball and reconnects from the last good seq', async (_kind, sent) => {
  const template = await bowlNext(store);
  await wipe(pool);
  store = await openStore(pool);
  const server = await scripted((socket, since, connection) => {
    for (const seq of connection === 1 ? sent : [since + 1, since + 2]) {
      socket.send(fakeBall(template, seq));
    }
  });
  const feed = open(server.port);
  await until(() => feed.match()?.lastSeq === 4, 'ball 4');
  expect(server.sinces).toEqual([0, 2]);
  expect(feed.match()!.score).toBe(4 * template.runs);
});

it('accepts a jump that the server confirms, and loads the match again', async () => {
  const template = await bowlNext(store);
  await wipe(pool);
  store = await openStore(pool);
  const server = await scripted((socket, since) => {
    if (since < 50) {
      socket.send(fakeBall(template, 50));
      // What a restored server would now return.
      server.match.matchStartSeq = 50;
      server.balls.splice(0, 1, { ...template, seq: 50 });
    } else socket.send(fakeBall(template, since + 1));
  });
  const feed = open(server.port);
  await until(() => feed.match()?.lastSeq === 51, 'ball 51');
  expect(server.sinces).toEqual([0, 0, 50]);
  expect(feed.match()).toMatchObject({ matchStartSeq: 50, score: 2 * template.runs });
});

it('waits longer after each failed attempt, and keeps using the last delay', async () => {
  const server = await scripted(() => {});
  const feed = open(server.port, [30, 90, 200]);
  await feed.live();
  server.refuse();
  await until(() => server.times.length >= 6, 'five attempts');
  const waits = server.times.slice(1).map((time, index) => time - server.times[index]!);
  // The first is from connecting to the first retry, so it only has a lower limit.
  for (const [index, least] of [30, 90, 200, 200, 200].entries()) {
    expect(waits[index]).toBeGreaterThanOrEqual(least - 2);
  }
  expect(waits[1]).toBeLessThan(190);
  expect(feed.now()).toMatchObject({ connection: 'reconnecting', view: { match: { id: 'demo' } } });
});
