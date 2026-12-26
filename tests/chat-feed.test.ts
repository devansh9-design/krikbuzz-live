// The web app's own chat code, run in Node against a real server.

import { afterAll, afterEach, beforeEach, expect, it } from 'vitest';
import type { RunningServer } from '../src/server/server.js';
import { openStore } from '../src/server/store.js';
import { startChat, type ChatFeed, type ChatState } from '../src/web/chat-feed.js';
import { startFeed, type FeedState } from '../src/web/feed.js';
import { addFans, newTestPool, pause, range, say, startTestServer, until, wipe, type Fan } from './helpers.js';

const pool = newTestPool();
const running: { stop(): void }[] = [];
let server: RunningServer;
let fans: Fan[];
const start = (port = 0) => startTestServer({ pool, port, intervalMs: 100, logStream: { write: () => {} } });

beforeEach(async () => {
  await wipe(pool);
  await openStore(pool);
  fans = await addFans(pool, ...range(1, 20).map((n) => `Fan ${n}`));
  server = await start();
});
afterEach(async () => {
  for (const each of running.splice(0)) each.stop();
  await server.stop();
});
afterAll(() => pool.end());

/** Connected as in App.tsx. */
function openPage() {
  const origin = `http://localhost:${server.port}`;
  const states: ChatState[] = [];
  let feedState: FeedState | null = null;
  let opened = 0;
  const chat: ChatFeed = startChat({ origin, matchId: 'demo', retryDelaysMs: [20], onChange: (state) => states.push(state) });
  const feed = startFeed({
    origin,
    retryDelaysMs: [20, 40],
    onChange: (state) => (feedState = state),
    onOpen() {
      opened++;
      chat.reload();
    },
    onChat: (message) => chat.add(message),
  });
  running.push(feed, chat);
  return {
    chat, states,
    texts: () => states.at(-1)?.messages?.map(({ text }) => text) ?? null,
    connection: () => feedState?.connection,
    seq: () => feedState?.view?.match.lastSeq ?? 0,
    opened: () => opened,
  };
}

/** Different fans, so that nobody reaches the limit. */
const sayAll = async (numbers: number[]) => {
  for (const n of numbers) expect((await say(server.port, fans[n % fans.length]!, `message ${n}`)).status).toBe(201);
};
const messages = (numbers: number[]) => numbers.map((n) => `message ${n}`);

/** Saved as if another server had taken it while this page was away. */
const saveDirectly = (from: number, to: number) =>
  pool.query(
    `INSERT INTO chat_messages (match_id, user_id, text, status, moderated_by)
     SELECT 'demo', $1, 'message ' || n, 'visible', 'ai' FROM generate_series($2::integer, $3::integer) n ORDER BY n`,
    [fans[0]!.id, from, to],
  );

it('loads the chat, adds live messages once, and keeps counting balls', async () => {
  await sayAll([1, 2]);
  const page = openPage();
  await until(() => page.texts()?.length === 2, 'the history');
  await sayAll([3, 4, 5]);
  await until(() => page.texts()?.length === 5, 'live messages');
  expect(page.texts()).toEqual(messages(range(1, 5)));
  const seq = page.seq();
  await until(() => page.seq() >= seq + 5, 'more balls');
  // A wrong seq would have made the page reconnect.
  expect(page.opened()).toBe(1);
});

it('gets each message it missed while offline once, in order', async () => {
  const page = openPage();
  await until(() => page.texts() !== null, 'the page');
  await sayAll([1, 2, 3]);
  const { port } = server;
  await server.stop();
  await until(() => page.connection() === 'reconnecting', 'the lost connection');
  await saveDirectly(4, 9);
  server = await start(port);
  await sayAll([10, 11]);
  await until(() => page.texts()?.length === 11, 'the missed messages');
  await sayAll([12]);
  await until(() => page.texts()?.length === 12, 'another');
  expect(page.texts()).toEqual(messages(range(1, 12)));
});

it('never hides a gap: after missing over 50, it shows only the last 50', async () => {
  const page = openPage();
  await until(() => page.texts() !== null, 'the page');
  await sayAll([1, 2, 3]);
  const { port } = server;
  await server.stop();
  await saveDirectly(4, 70);
  server = await start(port);
  await until(() => page.texts()?.length === 50, 'the last 50');
  expect(page.texts()).toEqual(messages(range(21, 70)));
});

it('sorts messages that arrive while the history is loading or out of order', async () => {
  await sayAll([1, 2, 3]);
  const page = openPage();
  await until(() => page.texts()?.length === 3, 'the history');
  const [one, two, three] = page.states.at(-1)!.messages!;
  const states: ChatState[] = [];
  const chat = startChat({ origin: `http://localhost:${server.port}`, matchId: 'demo', onChange: (state) => states.push(state) });
  running.push(chat);
  chat.add(three!);
  chat.reload();
  chat.add(one!);
  await until(() => Boolean(states.at(-1)?.messages), 'loading');
  chat.add(two!);
  expect(states.at(-1)!.messages).toEqual([one, two, three]);
});

it('says so when loading fails, and tries again', async () => {
  await sayAll([1]);
  const page = openPage();
  await until(() => page.texts()?.length === 1, 'the history');
  await pool.query('ALTER TABLE chat_messages RENAME TO hidden_messages');
  try {
    page.chat.reload();
    await until(() => Boolean(page.states.at(-1)?.error), 'the error');
    expect(page.texts()).toEqual(messages([1]));
  } finally {
    await pool.query('ALTER TABLE hidden_messages RENAME TO chat_messages');
  }
  await until(() => page.states.at(-1)?.error === null, 'the retry');
  await pause(50);
  expect(page.texts()).toEqual(messages([1]));
});
