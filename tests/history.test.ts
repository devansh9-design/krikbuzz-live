// The full history over REST: compressed blocks, limits and clients that are slow or leave.

import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, gunzipSync, gzipSync, inflateRawSync } from 'node:zlib';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { BlockOptions } from '../src/server/blocks.js';
import { openCommentaryStore } from '../src/server/commentary-store.js';
import { openHistories, openHistory, type Histories, type History } from '../src/server/history.js';
import { createLimit } from '../src/server/limit.js';
import { openStore, type MatchStore } from '../src/server/store.js';
import type { Ball, BallsResponse } from '../src/shared/types.js';
import { openBrowser } from './browser.js';
import { bowlNext, newTestPool, pause, range, startHub, until, Viewer, wipe } from './helpers.js';

const BALLS = 1620;
const PATH = '/api/matches/demo/balls';
const pool = newTestPool();
let store: MatchStore;
const cleanups: (() => Promise<unknown> | unknown)[] = [];

beforeAll(async () => {
  await wipe(pool);
  store = await openStore(pool);
  for (let n = 0; n < BALLS; n++) await bowlNext(store);
}, 60_000);
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
afterAll(() => pool.end());

/** A server whose blocks are kept at once, unless the options say otherwise. */
async function start(source: MatchStore = store, options: BlockOptions = { keepAfterMs: 0 }, histories?: Histories) {
  const reads: number[] = [];
  const counting: MatchStore = {
    ...source,
    getBalls(since, limit) {
      reads.push(since);
      return source.getBalls(since, limit);
    },
  };
  const used = histories ?? openHistories({ demo: counting, sandbox: counting }, createLimit(), options);
  const server = await startHub(counting, {}, { histories: used, logStream: { write: () => {} } });
  cleanups.push(server.stop);
  const lines = openCommentaryStore(pool, createLimit(), (keys, isCertain) => used.demo.changed(keys.map(({ seq }) => seq), isCertain));
  return {
    ...server, reads, history: used.demo,
    addLine: (seq: number, line: string) => lines.saveAi([{ matchId: 'demo', seq, line }]),
  };
}

interface Raw {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

/** Exactly the bytes that were sent. fetch() would decompress them. */
const raw = (port: number, path = PATH, headers: http.OutgoingHttpHeaders = { 'Accept-Encoding': 'gzip' }, method = 'GET') =>
  new Promise<Raw>((resolve, reject) => {
    http.request({ host: 'localhost', port, path, headers, method, agent: false }, (response) => {
      const chunks: Buffer[] = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode!, headers: response.headers, body: Buffer.concat(chunks) }));
    }).on('error', reject).end();
  });

const ballsIn = (text: Buffer | string) => (JSON.parse(String(text)) as BallsResponse).balls;
const download = async (port: number) => ballsIn(gunzipSync((await raw(port)).body));

describe('the download', () => {
  it('has the same balls compressed, uncompressed and over the WebSocket, in order, once each', async () => {
    const { port } = await start();
    const viewer = new Viewer(port, 0);
    cleanups.push(() => viewer.drop());
    await viewer.reached(BALLS);

    for (const path of [PATH, `${PATH}?since=0`]) {
      const zipped = await raw(port, path);
      expect(zipped.status).toBe(200);
      expect(zipped.headers).toMatchObject({
        'content-encoding': 'gzip', 'content-type': 'application/json; charset=utf-8', vary: 'Accept-Encoding',
      });
      const text = gunzipSync(zipped.body);
      const balls = ballsIn(text);
      expect(balls.map(({ seq }) => seq)).toEqual(range(1, BALLS));
      expect(balls.map((ball) => JSON.stringify(ball))).toEqual(viewer.frames);

      // One stream with one header and one checksum, not several gzip files end to end.
      expect(inflateRawSync(zipped.body.subarray(10, -8)).equals(text)).toBe(true);
      expect(zipped.body.readUInt32LE(zipped.body.length - 8)).toBe(crc32(text));
      expect(zipped.body.readUInt32LE(zipped.body.length - 4)).toBe(text.length);

      const plain = await raw(port, path, {});
      expect(plain.headers['content-encoding']).toBeUndefined();
      expect(plain.headers.vary).toBe('Accept-Encoding');
      expect(plain.body.equals(text)).toBe(true);
      expect(zipped.body.length).toBeLessThan(text.length / 8);
    }
    // Node's own client, which decompresses by itself.
    expect(((await (await fetch(`http://localhost:${port}${PATH}`)).json()) as BallsResponse).balls).toEqual(viewer.balls);
  }, 30_000);

  it('is the same in a real browser as over its WebSocket', async () => {
    const { port } = await start();
    const browser = await openBrowser();
    cleanups.push(() => browser.close());
    const page = await browser.newPage();
    // Any page of this server, so that the browser allows the requests.
    await page.goto(`http://localhost:${port}/api/health`);
    const found = await page.evaluate(async ({ path, count }) => {
      const response = await fetch(path);
      const { balls } = await response.json() as { balls: { seq: number }[] };
      const frames = await new Promise<string[]>((resolve) => {
        const all: string[] = [];
        const socket = new WebSocket(`ws://${location.host}/ws?matchId=demo&since=0`);
        socket.onmessage = ({ data }) => {
          if (all.push(data) === count) resolve(all);
        };
      });
      return {
        encoding: response.headers.get('content-encoding'),
        seqs: balls.map(({ seq }) => seq),
        isSame: JSON.stringify(balls) === `[${frames.join(',')}]`,
      };
    }, { path: PATH, count: BALLS });
    expect(found.encoding).toBe('gzip');
    expect(found.seqs).toEqual(range(1, BALLS));
    expect(found.isSame).toBe(true);
  }, 30_000);

  it.each([
    ['gzip', true], ['GZIP', true], ['br, gzip;q=0.5', true], ['*', true], ['deflate, *;q=0.1', true],
    ['', false], ['identity', false], ['br', false], ['gzip;q=0', false], ['gzip; q=0.0, *', false], ['*;q=0', false],
  ])('for Accept-Encoding "%s": gzip is %s', async (accepted, isZipped) => {
    const { port } = await start();
    const response = await raw(port, PATH, { 'Accept-Encoding': accepted });
    expect(response.headers['content-encoding']).toBe(isZipped ? 'gzip' : undefined);
    expect(ballsIn(isZipped ? gunzipSync(response.body) : response.body)).toHaveLength(BALLS);
  });

  it('reads each full block once, also for downloads that start together', async () => {
    const { port, reads, history } = await start();
    const all = await Promise.all(range(1, 10).map(() => download(port)));
    for (const balls of all) expect(balls).toHaveLength(BALLS);
    expect(reads.filter((since) => since < 1500).sort((a, b) => a - b)).toEqual([0, 500, 1000]);
    expect(history.kept().blocks).toBe(3);
    // The balls after the last full block are read every time.
    expect(reads.filter((since) => since === 1500)).toHaveLength(10);
  });

  it('answers a HEAD request without reading the history', async () => {
    const { port, reads } = await start();
    expect(await raw(port, PATH, {}, 'HEAD')).toMatchObject({ status: 200, body: Buffer.alloc(0) });
    expect(reads).toEqual([]);
  });

  it('compresses the balls after some seq too', async () => {
    const { port } = await start();
    const all = await download(port);
    for (const since of [100, 1500]) {
      const response = await raw(port, `${PATH}?since=${since}`);
      expect(response.headers['content-encoding']).toBe('gzip');
      expect(ballsIn(gunzipSync(response.body))).toEqual(all.slice(since));
      expect(ballsIn((await raw(port, `${PATH}?since=${since}`, {})).body)).toEqual(all.slice(since));
    }
  });
});

describe('commentary', () => {
  it('appears in the next download, and only its block is made again', async () => {
    const { port, reads, addLine } = await start();
    await download(port);
    for (const [seq, block] of [[3, 0], [500, 0], [501, 500], [1000, 500], [BALLS, 1500]] as const) {
      const before = await download(port);
      reads.length = 0;
      const line = `A line for ball ${seq}`;
      expect(await addLine(seq, line)).toHaveLength(1);
      const after = await download(port);
      expect(after[seq - 1]).toMatchObject({ seq, commentary: line, commentarySource: 'ai' });
      expect(after).toEqual(before.map((ball) => (ball.seq === seq ? after[seq - 1] : ball)));
      // The newest balls are always read.
      expect(reads).toEqual([...new Set([block, 1500])]);
    }
  }, 30_000);

  it('added during a download leaves it whole, and is in the next one', async () => {
    let onRead: ((since: number) => Promise<void>) | null = null;
    const { port, addLine } = await start({
      ...store,
      async getBalls(since, limit) {
        const balls = await store.getBalls(since, limit);
        // The balls are read by now, so a line saved here isn't in them.
        await onRead?.(since);
        return balls;
      },
    });
    const seqs = [7, 707, 1607];
    onRead = async (since) => {
      const seq = seqs.find((each) => each > since && each <= since + 500);
      if (seq) await addLine(seq, `Late line ${seq}`);
    };
    const during = await download(port);
    onRead = null;
    expect(during.map(({ seq }) => seq)).toEqual(range(1, BALLS));
    for (const seq of seqs) expect(during[seq - 1]!.commentary).toBeNull();
    const next = await download(port);
    expect(next.map(({ seq }) => seq)).toEqual(range(1, BALLS));
    for (const seq of seqs) expect(next[seq - 1]!.commentary).toBe(`Late line ${seq}`);
    expect(next.filter(({ commentary }) => commentary?.startsWith('Late line'))).toHaveLength(3);
  }, 30_000);

  it('from another server is seen in the first 3 minutes, when no block is kept', async () => {
    let time = 0;
    const { port, history } = await start(store, { now: () => time });
    await download(port);
    expect(history.kept().blocks).toBe(0);
    // Not through this server, so it isn't told.
    await pool.query(`UPDATE balls SET commentary = 'From elsewhere', commentary_source = 'ai' WHERE match_id = 'demo' AND seq = 20`);
    time = 3 * 60_000 - 1;
    expect((await download(port))[19]!.commentary).toBe('From elsewhere');
    expect(history.kept().blocks).toBe(0);
    time++;
    await download(port);
    expect(history.kept().blocks).toBe(3);
  });

  it('that may or may not have been saved keeps its block out of memory for a minute', async () => {
    let time = 0;
    const { port, history } = await start(store, { keepAfterMs: 0, now: () => time });
    await download(port);
    const failing = openCommentaryStore(
      { query: () => Promise.reject(new Error('Lost')) } as never, createLimit(),
      (keys, isCertain) => history.changed(keys.map(({ seq }) => seq), isCertain),
    );
    await expect(failing.saveFallback([{ matchId: 'demo', seq: 600, line: 'x' }])).rejects.toThrow('Lost');
    await download(port);
    expect(history.kept().blocks).toBe(2);
    time = 60_000;
    await download(port);
    expect(history.kept().blocks).toBe(3);
  });
});

/** Many balls with text that hardly shrinks, so that a download is far larger than any buffer. */
function largeStore(count: number, delayMs = 0): MatchStore {
  const [template] = [{ type: 'ball', description: '', emittedAt: '' } as Ball];
  return {
    ...store,
    getLast: async () => ({ seq: count, emittedAt: null }),
    async getBalls(since, limit) {
      if (delayMs > 0) await pause(delayMs);
      return range(since + 1, Math.min(count, since + limit)).map((seq) => ({ ...template, seq, commentary: randomBytes(300).toString('hex') }));
    },
  };
}

describe('clients', () => {
  const COUNT = 200_000; // 400 blocks, about 60 MB compressed
  const connect = (port: number) =>
    new Promise<http.IncomingMessage>((resolve, reject) => {
      http.get({ host: 'localhost', port, path: PATH, headers: { 'Accept-Encoding': 'gzip' }, agent: false }, resolve).on('error', reject);
    });

  it('that read slowly make the server wait, and still get everything', async () => {
    const { port, reads } = await start(largeStore(COUNT));
    const response = await connect(port);
    // Nothing is read here until a "data" listener is added.
    await until(() => reads.length > 1, 'the download to start');
    let before = -1;
    while (before !== reads.length) {
      before = reads.length;
      await pause(500);
    }
    expect(reads.length).toBeLessThan(100);
    const chunks: Buffer[] = [];
    for await (const chunk of response) chunks.push(chunk);
    expect(reads.length).toBe(COUNT / 500 + 1);
    const text = gunzipSync(Buffer.concat(chunks));
    expect(text.toString('latin1').match(/"seq":\d+/g)).toHaveLength(COUNT);
  }, 60_000);

  it('that leave stop their download', async () => {
    const { port, reads } = await start(largeStore(COUNT, 5));
    const response = await connect(port);
    response.resume();
    await until(() => reads.length > 10, 'some blocks');
    response.destroy();
    await pause(200);
    const stopped = reads.length;
    await pause(300);
    expect(reads.length).toBe(stopped);
    expect(stopped).toBeLessThan(200);
  });

  it('get a 500 if the first block fails, and a broken connection if a later one does', async () => {
    let failAt = 0;
    const { port, history } = await start({
      ...store,
      getBalls: (since, limit) => (since === failAt ? Promise.reject(new Error('Lost')) : store.getBalls(since, limit)),
    });
    const failed = await raw(port);
    expect(failed.status).toBe(500);
    expect(JSON.parse(String(failed.body)).error.code).toBe('internal_error');
    failAt = 1000;
    await expect(raw(port)).rejects.toThrow();
    // A block that failed isn't kept.
    expect(history.kept().blocks).toBe(2);
    failAt = -1;
    expect(await download(port)).toHaveLength(BALLS);
  });
});

it('joins blocks over a jump in seq, as after a database restore', async () => {
  // Nothing in blocks 0, 2 and 3.
  const seqs = [...range(601, 900), ...range(2100, 2130)];
  const source = {
    getLast: async () => ({ seq: 2130, emittedAt: null }),
    getBalls: async (since: number, limit: number) => seqs.filter((seq) => seq > since).slice(0, limit).map((seq) => ({ seq }) as Ball),
  };
  const history: History = openHistory(source, createLimit(), { keepAfterMs: 0 });
  for (const asGzip of [true, false]) {
    const chunks: Buffer[] = [];
    for await (const chunk of await (await history.open()).start(asGzip)) chunks.push(chunk);
    const body = Buffer.concat(chunks);
    expect(ballsIn(asGzip ? gunzipSync(body) : body).map(({ seq }) => seq)).toEqual(seqs);
  }
  const empty = openHistory({ getLast: async () => ({ seq: 0, emittedAt: null }), getBalls: async () => [] }, createLimit());
  const chunks: Buffer[] = [];
  for await (const chunk of await (await empty.open()).start(true)) chunks.push(chunk);
  expect(gunzipSync(Buffer.concat(chunks)).toString()).toBe('{"balls":[]}');
});

it('allows 30 large downloads an hour from one address, whatever their since, and any number of others', async () => {
  const LARGE = 333_334; // At 30 bytes a ball, just over 10 MB.
  let last = LARGE + 1;
  const counting: MatchStore = { ...store, getLast: async () => ({ seq: last, emittedAt: null }) };
  // Nothing has been downloaded yet, as right after a restart. Each download stops after its first bytes.
  const { port, stop } = await startHub(counting, {}, { onRender: true });
  cleanups.push(stop);
  const get = (path: string, address = '203.0.113.1', headers = {}) =>
    new Promise<{ status: number; retryAfter: number; body: string }>((resolve, reject) => {
      const request = http.get({ host: 'localhost', port, path, agent: false, headers: { 'CF-Connecting-IP': address, ...headers } }, (response) => {
        const retryAfter = Number(response.headers['retry-after']);
        response.on('error', () => undefined);
        response.once('data', (chunk) => {
          resolve({ status: response.statusCode!, retryAfter, body: String(chunk) });
          request.destroy();
        });
      }).on('error', reject);
    });

  // since=0, missing and 1 all count together, with and without gzip.
  const paths = [PATH, `${PATH}?since=0`, `${PATH}?since=1`];
  for (let n = 0; n < 30; n++) {
    expect((await get(paths[n % 3]!, undefined, n % 2 ? { 'Accept-Encoding': 'gzip' } : {})).status).toBe(200);
  }
  for (const path of paths) {
    const refused = await get(path);
    expect(refused.status).toBe(429);
    expect(JSON.parse(refused.body).error.code).toBe('rate_limited');
    expect(refused.retryAfter).toBeGreaterThan(3500);
    expect(refused.retryAfter).toBeLessThanOrEqual(3600);
  }
  expect((await get(PATH, '203.0.113.2')).status).toBe(200);
  // Smaller ones are never limited: later balls, a limit, or a shorter history.
  for (const query of ['?since=2', '?since=1000', '?limit=1000', '?since=0&limit=5']) expect((await get(PATH + query)).status).toBe(200);
  last = LARGE - 1;
  for (let n = 0; n < 5; n++) expect((await get(PATH)).status).toBe(200);
}, 60_000);

it('keeps at most a fixed size of blocks, and drops the least recently used', async () => {
  const reads: number[] = [];
  const source = {
    getLast: async () => ({ seq: 2000, emittedAt: null }),
    async getBalls(since: number, limit: number) {
      reads.push(since);
      return range(since + 1, Math.min(2000, since + limit)).map((seq) => ({ seq, commentary: randomBytes(20).toString('hex') }) as Ball);
    },
  };
  const probe = openHistory(source, createLimit(), { keepAfterMs: 0 });
  const readAll = async (history: History) => {
    reads.length = 0;
    const chunks: Buffer[] = [];
    for await (const chunk of await (await history.open()).start(true)) chunks.push(chunk);
    expect(ballsIn(gunzipSync(Buffer.concat(chunks))).map(({ seq }) => seq)).toEqual(range(1, 2000));
    return reads.filter((since) => since < 2000);
  };
  await readAll(probe);
  const { blocks, bytes } = probe.kept();
  expect(blocks).toBe(4);

  // Room for a little over three of the four.
  const maxKeptBytes = Math.floor((bytes / 4) * 3.2);
  const history = openHistory(source, createLimit(), { keepAfterMs: 0, maxKeptBytes });
  expect(await readAll(history)).toEqual([0, 500, 1000, 1500]);
  expect(history.kept().blocks).toBe(3);
  expect(history.kept().bytes).toBeLessThanOrEqual(maxKeptBytes);
  // Block 0 was the oldest, so it went first. Starting a download reads it again, and then block 1 goes.
  reads.length = 0;
  (await (await history.open()).start(true)).destroy();
  expect(reads).toEqual([0]);
  expect(history.kept().blocks).toBe(3);
  expect(await readAll(history)).toEqual([500, 1000, 1500]);
  // A dropped block no longer counts.
  history.changed(range(1, 2000), true);
  expect(history.kept()).toEqual({ blocks: 0, bytes: 0 });
  await Promise.all(range(1, 5).map(() => readAll(history)));
  expect(history.kept().bytes).toBeLessThanOrEqual(maxKeptBytes);
});

it('compresses JSON above 1 KB, and serves the compressed copies of built files', async () => {
  const webRoot = await mkdtemp(join(tmpdir(), 'krikbuzz-static-'));
  cleanups.push(() => rm(webRoot, { recursive: true, force: true }));
  const script = 'console.log("ball");'.repeat(500);
  await writeFile(join(webRoot, 'app.js'), script);
  await writeFile(join(webRoot, 'app.js.gz'), gzipSync(script));
  const server = await startHub(store, {}, { webRoot });
  cleanups.push(server.stop);

  const large = await raw(server.port, '/api/matches/demo/balls?limit=5');
  expect(large.headers).toMatchObject({ 'content-encoding': 'gzip', 'content-length': String(large.body.length), vary: 'Accept-Encoding' });
  expect(ballsIn(gunzipSync(large.body))).toHaveLength(5);
  expect((await raw(server.port, '/api/matches/demo/balls?limit=5', {})).headers['content-encoding']).toBeUndefined();
  const small = await raw(server.port, '/api/health');
  expect(small.headers['content-encoding']).toBeUndefined();
  expect(String(small.body)).toBe('{"status":"ok"}');

  const file = await raw(server.port, '/app.js');
  expect(file.headers).toMatchObject({ 'content-encoding': 'gzip', vary: expect.stringMatching(/accept-encoding/i) });
  expect(file.headers['content-type']).toContain('javascript');
  expect(String(gunzipSync(file.body))).toBe(script);
  expect(String((await raw(server.port, '/app.js', {})).body)).toBe(script);
});
