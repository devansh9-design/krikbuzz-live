import type pg from 'pg';
import WebSocket from 'ws';
import type { AddressInfo } from 'node:net';
import { buildApp, type AppOptions } from '../src/server/app.js';
import { testDatabaseUrl } from '../src/server/config.js';
import { createPool } from '../src/server/db.js';
import type { Accounts } from '../src/server/accounts.js';
import { createToken } from '../src/server/tokens.js';
import { createHub, type HubOptions } from '../src/server/hub.js';
import { startServer, type ServerOptions } from '../src/server/server.js';
import type { Ask } from '../src/server/ask.js';
import type { Chat } from '../src/server/chat.js';
import type { Predictions } from '../src/server/predictions.js';
import type { MatchStore } from '../src/server/store.js';
import { openOver } from '../src/shared/predictions.js';
import type { Ball, BallsResponse, ChatEvent, ChatMessage, CommentaryEvent, MatchesResponse, OverResult } from '../src/shared/types.js';

try {
  process.loadEnvFile('.env');
} catch {
  // The variables may be set another way. If they aren't, testDatabaseUrl says so.
}

/** Each test process has its own schema, so the test files can run at the same time. */
export const SCHEMA = `test_${process.env.VITEST_POOL_ID ?? 0}`;

/** Connection options for this process's schema. */
export const TEST_OPTIONS = `-c search_path=${SCHEMA}`;

/**
 * Many test files share one PostgreSQL. So idle connections are closed, and commits don't wait
 * for the disk, which only matters if the computer loses power.
 */
export const newTestPool = (extra: pg.PoolConfig = {}): pg.Pool =>
  createPool(testDatabaseUrl(), {
    options: `${TEST_OPTIONS} -c synchronous_commit=off`, application_name: SCHEMA, idleTimeoutMillis: 10_000, ...extra,
  });

/** Deletes everything in this process's test schema. Checks the live connection, not only the URL. */
export async function wipe(pool: pg.Pool): Promise<void> {
  const { rows } = await pool.query('SELECT current_database() AS name');
  if (!/(^|_)test($|_)/.test(rows[0].name)) throw new Error('Refusing to wipe a non-test database');
  await pool.query(`CREATE SCHEMA IF NOT EXISTS ${SCHEMA}`);
  await pool.query(
    `DROP TABLE IF EXISTS ${SCHEMA}.ai_usage, ${SCHEMA}.chat_messages, ${SCHEMA}.predictions, ${SCHEMA}.balls, ${SCHEMA}.match_cycles, ${SCHEMA}.matches,
       ${SCHEMA}.schema_migrations, ${SCHEMA}.users`,
  );
}

/** Bowls after whatever is stored. */
export async function bowlNext(store: MatchStore): Promise<Ball> {
  const ball = await store.bowl((await store.getLast()).seq);
  if (typeof ball === 'string') throw new Error(`No ball: ${ball}`);
  return ball;
}

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function until(condition: () => boolean, what: string, ms = 20_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await pause(2);
  }
}

export const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

export const TEST_AUTH = {
  jwtSecret: 'only-for-tests-0123456789-abcdefghij',
  adminEmail: 'boss@example.com',
  adminPassword: 'admin-password-for-tests',
};

export const startTestServer = (options: Omit<ServerOptions, 'auth'> & Partial<ServerOptions>) =>
  startServer({ auth: TEST_AUTH, ...options });

export interface Fan {
  id: string;
  name: string;
  token: string;
}

/** Fans who can use the API but can't log in, because hashing passwords would take too long. */
export async function addFans(pool: pg.Pool, ...names: string[]): Promise<Fan[]> {
  const { rows } = await pool.query(
    `INSERT INTO users (email, password_hash, name)
     SELECT gen_random_uuid() || '@example.com', 'none', name FROM unnest($1::text[]) AS name
     RETURNING id, name`,
    [names],
  );
  return Promise.all(rows.map(async ({ id, name }) => ({ id, name, token: await createToken(id, TEST_AUTH.jwtSecret) })));
}

/** Sends a prediction to a running server, and returns the status. */
export const predict = async (port: number, fan: Fan, body: object): Promise<number> => {
  const response = await fetch(`http://localhost:${port}/api/matches/demo/predictions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${fan.token}` },
    body: JSON.stringify(body),
  });
  await response.arrayBuffer();
  return response.status;
};

export interface ChatReply {
  status: number;
  body: ChatMessage & { error?: { code: string; message: string } };
  retryAfter: string | null;
  ms: number;
}

/** Sends a chat message to a running server. */
export async function say(port: number, fan: Fan | null, text: unknown, id = 'demo'): Promise<ChatReply> {
  const started = performance.now();
  const response = await fetch(`http://localhost:${port}/api/matches/${id}/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(fan && { Authorization: `Bearer ${fan.token}` }) },
    body: JSON.stringify({ text }),
  });
  const body = (await response.json()) as ChatReply['body'];
  return { status: response.status, body, retryAfter: response.headers.get('retry-after'), ms: performance.now() - started };
}

export const chatHistory = async (port: number, id = 'demo') =>
  ((await (await fetch(`http://localhost:${port}/api/matches/${id}/chat`)).json()) as { messages: ChatMessage[] }).messages;

/** The over that can be predicted now. */
export const openNow = async (port: number) => {
  const response = await fetch(`http://localhost:${port}/api/matches`);
  return openOver(((await response.json()) as MatchesResponse).matches[0]!);
};

/** The API and hub without a timer, so a test decides when each ball is published. */
export async function startHub(store: MatchStore, options: Partial<HubOptions> = {}, appOptions: Partial<AppOptions> = {}) {
  const stores = { demo: store, sandbox: store };
  // These tests don't log in, predict or chat.
  const app = buildApp({
    stores, accounts: {} as Accounts, predictions: {} as Predictions, chat: {} as Chat, ask: {} as Ask,
    ...appOptions,
  });
  const errors: unknown[] = [];
  const hub = createHub({ stores, onError: (error) => errors.push(error), ...options });
  app.server.on('upgrade', hub.upgrade);
  await app.listen({ port: 0, host: 'localhost' });
  const { port } = app.server.address() as AddressInfo;
  return {
    port,
    hub,
    errors,
    async stop() {
      await hub.close();
      await app.close();
    },
  };
}

export const ballsOverRest = async (port: number, since: number | string = 0, id = 'demo') => {
  const response = await fetch(`http://localhost:${port}/api/matches/${id}/balls?since=${since}`);
  return ((await response.json()) as BallsResponse).balls;
};

/** A raw WebSocket client that keeps every ball exactly as it was received. */
export class Viewer {
  readonly frames: string[] = [];
  readonly times: number[] = [];
  /** Each over result, with the seq of the ball received just before it. */
  readonly overs: { result: OverResult; after: number }[] = [];
  readonly chats: ChatMessage[] = [];
  /** Each line, with the seq of the ball received just before it. */
  readonly lines: { event: CommentaryEvent; after: number }[] = [];
  closeCode: number | null = null;
  socket!: WebSocket;

  constructor(
    public port: number,
    /** Undefined leaves `since` out. */
    since?: number | string,
    private readonly options: WebSocket.ClientOptions = {},
    private readonly matchId = 'demo',
  ) {
    this.connect(since === undefined ? '' : `&since=${since}`);
  }

  private connect(query: string): void {
    const socket = new WebSocket(`ws://localhost:${this.port}/ws?matchId=${this.matchId}${query}`, this.options);
    this.socket = socket;
    this.closeCode = null;
    socket.on('message', (data) => {
      if (socket !== this.socket) return;
      const text = String(data);
      if (text.startsWith('{"type":"over_result"')) {
        this.overs.push({ result: JSON.parse(text) as OverResult, after: this.lastSeq });
        return;
      }
      if (text.startsWith('{"type":"chat"')) {
        this.chats.push((JSON.parse(text) as ChatEvent).message);
        return;
      }
      if (text.startsWith('{"type":"commentary"')) {
        this.lines.push({ event: JSON.parse(text) as CommentaryEvent, after: this.lastSeq });
        return;
      }
      this.frames.push(text);
      this.times.push(Date.now());
    });
    socket.on('close', (code) => {
      if (socket === this.socket) this.closeCode = code;
    });
    socket.on('error', () => undefined);
  }

  get balls(): Ball[] {
    return this.frames.map((frame) => JSON.parse(frame) as Ball);
  }

  get lastSeq(): number {
    const last = this.frames.at(-1);
    return last ? (JSON.parse(last) as Ball).seq : 0;
  }

  /** Cuts the connection without a goodbye. */
  drop(): void {
    this.socket.terminate();
  }

  resume(port = this.port): void {
    this.port = port;
    this.connect(`&since=${this.lastSeq}`);
  }

  opened = () => until(() => this.socket.readyState === WebSocket.OPEN, 'a socket to open');
  reached = (seq: number, ms?: number) => until(() => this.lastSeq >= seq, `ball ${seq}`, ms);
  closed = () => until(() => this.closeCode !== null, 'a socket to close');
}
