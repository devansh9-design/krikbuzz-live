// Real sockets and a real PostgreSQL. The tests decide when each ball is published.

import http from 'node:http';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openStore, type MatchStore } from '../src/server/store.js';
import type { Ball, Match } from '../src/shared/types.js';
import {
  ballsOverRest, bowlNext, newTestPool, pause, range, startHub, until, Viewer, wipe,
} from './helpers.js';

const pool = newTestPool();
let store: MatchStore;
let server: Awaited<ReturnType<typeof startHub>>;
const viewers: Viewer[] = [];

const view = (since?: number | string, options = {}) => {
  const viewer = new Viewer(server.port, since, options);
  viewers.push(viewer);
  return viewer;
};
const bowl = async (count: number) => {
  const balls: Ball[] = [];
  while (balls.length < count) balls.push(await bowlNext(store));
  return balls;
};
/** Saves a ball, then sends it. One at a time, as the timer does. */
let releasing: Promise<unknown> = Promise.resolve();
const release = () => {
  const ball = releasing.then(async () => {
    const saved = await bowlNext(store);
    server.hub.publish(saved);
    return saved;
  });
  releasing = ball;
  return ball;
};

beforeEach(async () => {
  releasing = Promise.resolve();
  await wipe(pool);
  store = await openStore(pool);
});
afterEach(async () => {
  for (const viewer of viewers.splice(0)) viewer.drop();
  await server?.stop();
});
afterAll(() => pool.end());

it('sends the same balls as REST for every since, then live balls', async () => {
  const stored = await bowl(1050);
  const last = 1050;
  const matchEnd = stored.find((ball) => ball.result)!.seq;
  expect(stored.filter((ball) => ball.result).length).toBeGreaterThanOrEqual(3);
  server = await startHub(store);

  // The block size is 500, so these include exact blocks and one either side.
  const sinces = [0, 1, matchEnd - 1, matchEnd, 49, 50, 51, 549, 550, 551, last - 1, last];
  const withHistory = sinces.map((since) => ({ since, viewer: view(since) }));
  const liveOnly = [view(), view(last + 1), view(999_999_999)];
  for (const { since, viewer } of withHistory) {
    await until(() => viewer.frames.length >= last - since, `history after ${since}`);
    expect(viewer.balls).toEqual(await ballsOverRest(server.port, since));
  }
  await Promise.all([...liveOnly, ...withHistory.map(({ viewer }) => viewer)].map((v) => v.opened()));
  await pause(100);
  expect(liveOnly.map((viewer) => viewer.frames.length)).toEqual([0, 0, 0]);

  const live = [await release(), await release(), await release()];
  for (const { since, viewer } of withHistory) {
    await viewer.reached(last + 3);
    expect(viewer.balls).toEqual(await ballsOverRest(server.port, since));
  }
  for (const viewer of liveOnly) {
    await viewer.reached(last + 3);
    expect(viewer.balls).toEqual(live);
  }
}, 60_000);

it('starts with the first ball when none is stored', async () => {
  server = await startHub(store);
  const both = [view(), view(0)];
  await Promise.all(both.map((viewer) => viewer.opened()));
  await pause(50);
  await release();
  await release();
  for (const viewer of both) {
    await viewer.reached(2);
    expect(viewer.balls.map((ball) => ball.seq)).toEqual([1, 2]);
  }
});

describe('history to live', () => {
  it('loses nothing when balls are released before, during and after every read', async () => {
    await bowl(1100);
    let extra = 12;
    const busy: MatchStore = {
      ...store,
      async getBalls(since, limit) {
        if (extra-- > 0) await release();
        const balls = await store.getBalls(since, limit);
        if (extra-- > 0) await release();
        if (extra-- > 0) await release();
        return balls;
      },
    };
    server = await startHub(busy);
    const all = [view(0), view(3), view(600), view(1099), view(1100)];
    const starts = [0, 3, 600, 1099, 1100];
    await until(() => extra <= 0, 'the extra balls');
    await release();
    const { seq } = await store.getLast();
    for (const [index, viewer] of all.entries()) {
      await viewer.reached(seq);
      expect(viewer.balls.map((ball) => ball.seq)).toEqual(range(starts[index]! + 1, seq));
    }
  }, 30_000);

  it('loses nothing when a ball is released at any instant around the switch to live', async () => {
    await bowl(5);
    /** Publishes after this many microtasks, or in a later phase of the event loop. */
    let instant: number | 'immediate' | 'timeout' = 0;
    let armed = false;
    const precise: MatchStore = {
      ...store,
      async getBalls(since, limit) {
        const balls = await store.getBalls(since, limit);
        if (armed) {
          armed = false;
          // Saved after the history was read, so only the queue or the live path can carry it.
          const late = await bowlNext(store);
          const publish = () => server.hub.publish(late);
          if (instant === 'immediate') setImmediate(publish);
          else if (instant === 'timeout') setTimeout(publish, 0);
          else {
            void (async () => {
              for (let n = 0; n < (instant as number); n++) await null;
              publish();
            })();
          }
        }
        return balls;
      },
    };
    server = await startHub(precise);
    // With history to send, the switch waits for the network. With none, it follows the read
    // within a few microtasks, so one of these instants falls exactly on it.
    for (const behind of [0, 3]) {
      for (const when of [...range(0, 60), 'immediate', 'timeout'] as const) {
        const { seq } = await store.getLast();
        instant = when;
        armed = true;
        const viewer = view(seq - behind);
        await viewer.reached(seq + 1, 2000);
        await release();
        await viewer.reached(seq + 2, 2000);
        expect(viewer.balls.map((ball) => ball.seq), `${behind} behind, instant ${when}`).toEqual(
          range(seq - behind + 1, seq + 2),
        );
        viewer.drop();
      }
    }
  }, 30_000);

  it('reads balls it was never given from the database', async () => {
    server = await startHub(store);
    const viewer = view();
    await viewer.opened();
    await release();
    await bowl(4); // saved, but not published
    await release();
    await viewer.reached(6);
    expect(viewer.balls).toEqual(await ballsOverRest(server.port));
  });

  it('passes on a real jump, and ignores a repeated ball', async () => {
    server = await startHub(store);
    const viewer = view(0);
    await viewer.opened();
    const first = await release();
    await pool.query('UPDATE matches SET last_seq = 100');
    await pool.query('UPDATE match_cycles SET first_seq = 100');
    await pool.query('DELETE FROM balls');
    server.hub.publish({ ...first, seq: 101 });
    server.hub.publish({ ...first, seq: 101 });
    server.hub.publish({ ...first, seq: 102 });
    await viewer.reached(102);
    expect(viewer.balls.map((ball) => ball.seq)).toEqual([1, 101, 102]);
  });

  it('continues after the database fails during history', async () => {
    await bowl(10);
    let failures = 2;
    server = await startHub({
      ...store,
      getLast: () => (failures-- > 0 ? Promise.reject(new Error('down')) : store.getLast()),
    });
    const viewer = view(0);
    await viewer.reached(10);
    expect(viewer.balls).toEqual(await ballsOverRest(server.port));
    expect(server.errors).toHaveLength(2);
  });
});

it('does not let a slow client with over 1,000 queued balls delay the others', async () => {
  await bowl(600);
  // 30 MB in the first block, because Windows accepts 10 MB for a local client that isn't reading.
  await pool.query(`UPDATE balls SET commentary = repeat('x', 60000), commentary_source = 'ai'`);
  const reads: number[] = [];
  server = await startHub({
    ...store,
    getBalls(since, limit) {
      reads.push(since);
      return store.getBalls(since, limit);
    },
  });

  const slow = view(0);
  await slow.opened();
  slow.socket.pause();
  const fast = view();
  await fast.opened();
  await pause(300);
  // The second block must wait for the first to be taken.
  expect(reads).toEqual([0]);

  const sent: number[] = [];
  for (let n = 0; n < 1200; n++) {
    await release();
    sent.push(Date.now());
  }
  await fast.reached(1800);
  expect(fast.balls.map((ball) => ball.seq)).toEqual(range(601, 1800));
  const slowest = Math.max(...fast.times.map((time, index) => time - sent[index]!));
  expect(slowest).toBeLessThan(250);
  expect(reads).toEqual([0]);

  slow.socket.resume();
  await slow.reached(1800);
  expect(slow.balls.map((ball) => ball.seq)).toEqual(range(1, 1800));
  // A dropped queue means the balls published meanwhile came from the database.
  expect(Math.max(...reads)).toBeGreaterThanOrEqual(1000);
  await release();
  await slow.reached(1801);
  expect(slow.balls).toEqual(await ballsOverRest(server.port));
}, 60_000);

describe('closing', () => {
  it('stops promptly while a request is in progress', async () => {
    let answer: Promise<Match> | undefined;
    const busy = await startHub({
      ...store,
      getMatch: () => (answer = pause(300).then(() => store.getMatch())),
    });
    const request = fetch(`http://localhost:${busy.port}/api/matches`).catch(() => 'cut off');
    await pause(100);
    const started = Date.now();
    await busy.stop();
    expect(Date.now() - started).toBeLessThan(1000);
    await request;
    // The next test deletes the tables this still needs.
    await answer;
  });

  it.each(['-1', '1.5', 'abc', '', '99999999999999999999', '1&since=2'])(
    'refuses since=%s with 4400',
    async (since) => {
      server = await startHub(store);
      const viewer = view(since);
      await viewer.closed();
      expect(viewer.closeCode).toBe(4400);
    },
  );

  it('refuses an unknown match with 4404, and any other path with 404', async () => {
    server = await startHub(store);
    for (const query of ['?matchId=other&since=0', '?since=0', '']) {
      const socket = new WebSocket(`ws://localhost:${server.port}/ws${query}`);
      const code = await new Promise((resolve) => {
        socket.onclose = (event) => resolve(event.code);
      });
      expect(code).toBe(4404);
    }
    const status = await new Promise((resolve) => {
      const headers = { Connection: 'Upgrade', Upgrade: 'websocket' };
      http
        .get({ port: server.port, host: 'localhost', path: '/other', headers })
        .on('response', (response) => resolve(response.statusCode));
    });
    expect(status).toBe(404);
  });

  it('waits before refusing, sends no balls meanwhile, and still stops with 1001', async () => {
    server = await startHub(store);
    const refused = view('abc');
    await refused.opened();
    const opened = Date.now();
    await release();
    await refused.closed();
    // Sent at once, the close is lost on Render. A little under 250 ms allows for timer rounding.
    expect(Date.now() - opened).toBeGreaterThan(200);
    expect(refused.closeCode).toBe(4400);
    expect(refused.frames).toEqual([]);

    const waiting = view('abc');
    await waiting.opened();
    await server.stop();
    await waiting.closed();
    expect(waiting.closeCode).toBe(1001);
  });

  it('ignores what clients send, and closes one that sends too much', async () => {
    server = await startHub(store);
    const [chatty, huge] = [view(), view()];
    await Promise.all([chatty.opened(), huge.opened()]);
    for (const text of ['hello', '{"type":"ball","seq":99}', '']) chatty.socket.send(text);
    huge.socket.send('x'.repeat(5000));
    await huge.closed();
    expect(huge.closeCode).toBe(1009);
    await release();
    await chatty.reached(1);
    expect(chatty.balls.map((ball) => ball.seq)).toEqual([1]);
  });

  it('drops a client that does not answer pings, and keeps one that does', async () => {
    server = await startHub(store, { pingMs: 60 });
    const [silent, healthy] = [view(undefined, { autoPong: false }), view()];
    await silent.closed();
    await pause(200);
    expect(silent.closeCode).toBe(1006);
    expect(healthy.closeCode).toBeNull();
  });
});
