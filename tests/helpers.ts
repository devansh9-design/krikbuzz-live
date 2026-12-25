import type pg from 'pg';
import WebSocket from 'ws';
import type { AddressInfo } from 'node:net';
import { buildApp } from '../src/server/app.js';
import { testDatabaseUrl } from '../src/server/config.js';
import { createPool } from '../src/server/db.js';
import type { Accounts } from '../src/server/accounts.js';
import { createHub, type HubOptions } from '../src/server/hub.js';
import { startServer, type ServerOptions } from '../src/server/server.js';
import type { MatchStore } from '../src/server/store.js';
import type { Ball, BallsResponse } from '../src/shared/types.js';

try {
  process.loadEnvFile('.env');
} catch {
  // The variables may be set another way. If they aren't, testDatabaseUrl says so.
}

/** Each test process has its own schema, so the test files can run at the same time. */
export const SCHEMA = `test_${process.env.VITEST_POOL_ID ?? 0}`;

export const newTestPool = (): pg.Pool =>
  createPool(testDatabaseUrl(), { options: `-c search_path=${SCHEMA}`, application_name: SCHEMA });

/** Deletes everything in this process's test schema. Checks the live connection, not only the URL. */
export async function wipe(pool: pg.Pool): Promise<void> {
  const { rows } = await pool.query('SELECT current_database() AS name');
  if (!/(^|_)test($|_)/.test(rows[0].name)) throw new Error('Refusing to wipe a non-test database');
  await pool.query(`CREATE SCHEMA IF NOT EXISTS ${SCHEMA}`);
  await pool.query(
    `DROP TABLE IF EXISTS ${SCHEMA}.balls, ${SCHEMA}.match_cycles, ${SCHEMA}.matches,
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

/** The API and hub without a timer, so a test decides when each ball is published. */
export async function startHub(store: MatchStore, options: Partial<HubOptions> = {}) {
  const stores = { demo: store, sandbox: store };
  // These tests don't log in.
  const app = buildApp({ stores, accounts: {} as Accounts });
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

/** A raw WebSocket client that keeps every message exactly as it was received. */
export class Viewer {
  readonly frames: string[] = [];
  readonly times: number[] = [];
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
      this.frames.push(String(data));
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
