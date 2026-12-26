// Commentary on whole servers and in the web app's own code. Never calls Google.

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RunningServer } from '../src/server/server.js';
import { openStore } from '../src/server/store.js';
import type { Ball, CommentaryEvent } from '../src/shared/types.js';
import { SHOWN_BALLS, startCommentary, type CommentaryFeed } from '../src/web/commentary-feed.js';
import { startFeed, type FeedState } from '../src/web/feed.js';
import { commentator, startFakeGemini, type FakeGemini } from './fake-gemini.js';
import {
  addFans, ballsOverRest, bowlNext, newTestPool, pause, range, say, startHub, startTestServer, until, Viewer, wipe,
} from './helpers.js';

const pool = newTestPool();
const cleanups: (() => unknown)[] = [];
let gemini: FakeGemini;
let logged = '';

beforeAll(async () => {
  gemini = await startFakeGemini();
});
beforeEach(async () => {
  await wipe(pool);
  await openStore(pool);
  gemini.requests.length = 0;
  gemini.respond = commentator();
  logged = '';
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});
afterAll(async () => {
  await gemini.stop();
  await pool.end();
});

const SETTINGS = { maxBatch: 500, timeoutMs: 5000, watchedGapMs: 100, idleGapMs: 60_000 };
async function start({ port = 0, commentary = {}, limits = {}, hasKey = true, intervalMs = 60 } = {}) {
  const server: RunningServer = await startTestServer({
    pool, port, intervalMs, gemini: hasKey ? gemini.settings(limits) : null,
    commentary: { ...SETTINGS, ...commentary }, logStream: { write: (line) => void (logged += line) },
  });
  let isStopped = false;
  const stop = async () => {
    if (!isStopped) await server.stop();
    isStopped = true;
  };
  cleanups.push(stop);
  return { port: server.port, stop };
}
const view = (port: number, since?: number, matchId = 'demo') => {
  const viewer = new Viewer(port, since, {}, matchId);
  cleanups.push(() => viewer.drop());
  return viewer;
};

/** Connected as in App.tsx. */
function openPage(port: number, options: { missingAfterMs?: number; reloadGapMs?: number } = {}) {
  const origin = `http://localhost:${port}`;
  const shown: Ball[][] = [];
  let state: FeedState | null = null;
  let opened = 0;
  const commentary: CommentaryFeed = startCommentary({
    origin, matchId: 'demo', spreadMs: 0, reloadGapMs: 0, ...options, onChange: (balls) => shown.push(balls),
  });
  const feed = startFeed({
    origin,
    retryDelaysMs: [20, 40],
    onChange: (next) => (state = next),
    onOpen() {
      if (opened++ > 0) commentary.reload();
    },
    onBalls: (balls, isStart) => commentary.add(balls, isStart),
    onCommentary: (event) => commentary.update(event),
  });
  cleanups.push(() => {
    feed.stop();
    commentary.stop();
  });
  return { shown, now: () => shown.at(-1) ?? [], connection: () => state?.connection, opened: () => opened };
}

describe('live lines', () => {
  it('reach every open client once, after their ball, without changing balls, seq or over results', async () => {
    const { port } = await start();
    const viewers = [view(port), view(port), view(port, 0)];
    const other = view(port, undefined, 'sandbox');
    await until(() => viewers.every((viewer) => viewer.overs.length >= 3 && viewer.lines.length > 20), 'three overs');
    for (const viewer of viewers) {
      const { balls, lines } = viewer;
      expect(balls.map(({ seq }) => seq)).toEqual(range(balls[0]!.seq, balls.at(-1)!.seq));
      const seqs = lines.map(({ event }) => event.seq);
      expect(new Set(seqs).size).toBe(seqs.length);
      for (const { event, after } of lines) {
        expect(Object.keys(event)).toEqual(['type', 'seq', 'commentary', 'commentarySource']);
        expect(event.commentarySource).toBe('ai');
        if (balls[0]!.seq <= event.seq) expect(event.seq).toBeLessThanOrEqual(after);
      }
      // An over's result still follows its last ball, whatever else is sent.
      for (const { result, after } of viewer.overs) expect(balls.find(({ seq }) => seq === after)).toMatchObject({ over: result.over });
    }
    expect(other.lines).toEqual([]);
    const stored = new Map((await ballsOverRest(port)).map((ball) => [ball.seq, ball.commentary]));
    for (const { event } of viewers[0]!.lines) expect(stored.get(event.seq)).toBe(event.commentary);
  });

  it('wait until a client that is catching up has the balls they belong to', async () => {
    const store = await openStore(pool);
    for (let n = 0; n < 3; n++) await bowlNext(store);
    let letGo = () => {};
    const held = new Promise<void>((resolve) => (letGo = resolve));
    const hub = await startHub({ ...store, async getBalls(since, limit) {
      await held;
      return store.getBalls(since, limit);
    } });
    cleanups.push(hub.stop);
    const viewer = view(hub.port, 0);
    await viewer.opened();
    await pause(50);
    const line: CommentaryEvent = { type: 'commentary', seq: 2, commentary: 'No run', commentarySource: 'ai' };
    await hub.hub.publishCommentary('demo', [line]);
    await pause(50);
    expect(viewer.lines).toEqual([]);
    letGo();
    await until(() => viewer.lines.length === 1, 'the line');
    expect(viewer.lines[0]).toEqual({ event: line, after: 3 });
  });

  it('tells the worker how many are watching, also when a client vanishes', async () => {
    const counts: string[] = [];
    const hub = await startHub(await openStore(pool), { onWatching: (id, count) => counts.push(`${id} ${count}`) });
    cleanups.push(hub.stop);
    const one = view(hub.port);
    await one.opened();
    const two = view(hub.port, 0);
    await two.opened();
    one.drop();
    await until(() => counts.length === 3, 'the first to leave');
    two.drop();
    await until(() => counts.length === 4, 'the second to leave');
    expect(counts).toEqual(['demo 1', 'demo 2', 'demo 1', 'demo 0']);
  });
});

describe('the page', () => {
  it('shows the last 30 balls, newest first, and puts each line on its own ball', async () => {
    const { port } = await start();
    const page = openPage(port);
    await until(() => page.now().length === SHOWN_BALLS && page.now()[0]!.seq > 40 && page.now().filter((ball) => ball.commentary).length > 5, 'lines', 30_000);
    const balls = page.now();
    expect(balls).toHaveLength(30);
    expect(balls.map(({ seq }) => seq)).toEqual(range(balls.at(-1)!.seq, balls[0]!.seq).reverse());
    const stored = new Map((await ballsOverRest(port)).map((ball) => [ball.seq, ball]));
    for (const ball of balls.filter(({ commentary }) => commentary)) {
      expect(ball).toEqual(stored.get(ball.seq));
    }
    expect(page.opened()).toBe(1);
  });

  it('gets the lines it missed while offline, on the right balls', async () => {
    const first = await start({ commentary: { watchedGapMs: 60_000 } });
    const page = openPage(first.port, { missingAfterMs: 60_000 });
    await until(() => page.now().length >= 5, 'balls');
    await first.stop();
    await until(() => page.connection() === 'reconnecting', 'the lost connection');
    // Another server gives every ball its line meanwhile.
    await pool.query(`UPDATE balls SET commentary = 'line for ' || seq, commentary_source = 'ai' WHERE commentary IS NULL`);
    await start({ port: first.port, intervalMs: 3000, hasKey: false });
    await until(() => page.now().filter(({ commentary }) => commentary).length >= 5, 'the missed lines');
    const stored = new Map((await ballsOverRest(first.port)).map((ball) => [ball.seq, ball.commentary]));
    for (const ball of page.now()) expect(ball.commentary).toBe(stored.get(ball.seq));
    expect(page.now().some(({ commentary }) => commentary?.startsWith('line for'))).toBe(true);
  });

  it('asks again for a line that never came, but not more than once in the gap', async () => {
    const { port } = await start({ hasKey: false, intervalMs: 100 });
    const page = openPage(port, { missingAfterMs: 300, reloadGapMs: 500 });
    await until(() => page.now().length >= 3, 'balls');
    await pool.query(`UPDATE balls SET commentary = 'saved, not sent', commentary_source = 'fallback'`);
    await until(() => page.now().some(({ commentary }) => commentary), 'the reload');
    // Later balls never get a line, so it goes on asking, once every 500 ms.
    const real = globalThis.fetch;
    let asked = 0;
    globalThis.fetch = (input, init) => {
      if (String(input).includes(`limit=${SHOWN_BALLS}`)) asked++;
      return real(input, init);
    };
    cleanups.push(() => (globalThis.fetch = real));
    await pause(1700);
    expect(asked).toBeGreaterThanOrEqual(2);
    expect(asked).toBeLessThanOrEqual(4);
  });

  it('never puts a fallback over an AI line, whichever comes first', () => {
    const shown: Ball[][] = [];
    const feed = startCommentary({ origin: 'http://localhost:1', matchId: 'demo', onChange: (balls) => shown.push(balls) });
    cleanups.push(feed.stop);
    feed.add([{ seq: 1, commentary: null, commentarySource: null } as Ball], true);
    const line = (commentary: string, commentarySource: 'ai' | 'fallback') =>
      feed.update({ type: 'commentary', seq: 1, commentary, commentarySource });
    line('automatic', 'fallback');
    expect(shown.at(-1)![0]).toMatchObject({ commentary: 'automatic', commentarySource: 'fallback' });
    line('from AI', 'ai');
    line('automatic', 'fallback');
    line('another', 'ai');
    feed.update({ type: 'commentary', seq: 99, commentary: 'unknown ball', commentarySource: 'ai' });
    expect(shown).toHaveLength(3);
    expect(shown.at(-1)![0]).toMatchObject({ commentary: 'from AI', commentarySource: 'ai' });
  });
});

describe('sharing Gemini and the server', () => {
  it('chat still works when commentary has used its share', async () => {
    // 10 a day: 5 for commentary, of which 1 is for retries and 4 are scheduled.
    const [fan] = await addFans(pool, 'Asha');
    const { port } = await start({ limits: { rpd: 10 }, commentary: { idleGapMs: 60, watchedGapMs: 60 }, intervalMs: 40 });
    view(port);
    const used = () => gemini.requests.filter(({ message }) => message.includes('|')).length;
    await until(() => used() === 5, 'commentary to use its share');
    expect((await say(port, fan!, 'What a match')).status).toBe(201);
    expect((await say(port, fan!, 'a vile thing')).status).toBe(422);
    await pause(300);
    expect(used()).toBe(5);
    const { rows } = await pool.query('SELECT moderated_by FROM chat_messages');
    expect(rows.map((row) => row.moderated_by)).toEqual(['ai', 'ai']);
  });

  it('without a key, balls get fallbacks and nothing is sent', async () => {
    const { port } = await start({ hasKey: false, commentary: { times: { fallbackAfterMs: 200, fallbackCheckMs: 50 } } as object });
    const viewer = view(port);
    await until(() => viewer.lines.length >= 10, 'fallbacks');
    expect(new Set(viewer.lines.map(({ event }) => event.commentarySource))).toEqual(new Set(['fallback']));
    expect(gemini.requests).toEqual([]);
  });

  it('logs neither the key nor a line, and says so when the quota is too small', async () => {
    gemini.respond = commentator((lines) => lines.map((line) => `${line.split('|')[0]}|Secretly boring`));
    const { port } = await start({ limits: { rpd: 1000 }, commentary: { idleGapMs: 60 } });
    const viewer = view(port);
    await until(() => logged.includes('rejected 5 times'), 'a ball given up', 30_000);
    expect(viewer.lines.every(({ event }) => event.commentarySource === 'fallback')).toBe(true);
    expect(logged).toContain('too small for a line on every ball');
    expect(logged).not.toContain('test-key-never-logged');
    expect(logged).not.toContain('Secretly');
  });
});
