import type pg from 'pg';
import WebSocket from 'ws';
import type { AddressInfo } from 'node:net';
import { buildApp } from '../src/server/app.js';
import { testDatabaseUrl } from '../src/server/config.js';
import { createPool } from '../src/server/db.js';
import { createHub, type HubOptions } from '../src/server/hub.js';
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
       ${SCHEMA}.schema_migrations`,
  );
}

/** Bowls after whatever is stored. */
export async function bowlNext(store: MatchStore): Promise<Ball> {
  const ball = await store.bowl((await store.getLast()).seq);
  if (ball === 'stale') throw new Error('Another server bowled');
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

/** The API and hub without a timer, so a test decides when each ball is published. */
export async function startHub(store: MatchStore, options: Partial<HubOptions> = {}) {
  const app = buildApp({ store });
  const errors: unknown[] = [];
  const hub = createHub({ store, onError: (error) => errors.push(error), ...options });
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

export const ballsOverRest = async (port: number, since: number | string = 0) => {
  const response = await fetch(`http://localhost:${port}/api/matches/demo/balls?since=${since}`);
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
  ) {
    this.connect(since === undefined ? '' : `&since=${since}`);
  }

  private connect(query: string): void {
    const socket = new WebSocket(`ws://localhost:${this.port}/ws?matchId=demo${query}`, this.options);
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
