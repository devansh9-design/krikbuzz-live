import pg from 'pg';
import { MIGRATIONS } from './schema.js';
import type { Mark } from './timing.js';

/** Any number, as long as every server uses the same one. */
const MIGRATION_LOCK = 7_310_001;

export function createPool(connectionString: string, extra: pg.PoolConfig = {}): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    // Supabase's free pooler allows 15, and two servers overlap during a deployment.
    max: 5,
    keepAlive: true,
    connectionTimeoutMillis: 5_000,
    // Without this, a connection that dies silently would stop the match forever.
    query_timeout: 10_000,
    ...extra,
  });
  // Without a listener, losing an idle connection would stop the server. The pool replaces it.
  pool.on('error', (error) => console.error('Lost a database connection:', safeError(error)));
  return pool;
}

// Set inside each transaction, because a pooler may ignore settings made while connecting.
// The second one releases the lock if a server freezes in the middle of a transaction.
const BEGIN = `BEGIN;
  SET LOCAL lock_timeout = '5s';
  SET LOCAL idle_in_transaction_session_timeout = '10s'`;

/** Commits everything `work` does, or nothing. */
export async function inTransaction<T>(
  pool: pg.Pool,
  work: (client: pg.PoolClient) => Promise<T>,
  mark?: Mark,
): Promise<T> {
  const client = await pool.connect();
  mark?.('connect');
  let broken: Error | undefined;
  // The pool only listens while a connection is idle. Without this, losing the connection
  // during a transaction would stop the server.
  const onLost = (error: Error) => {
    broken = error;
  };
  client.on('error', onLost);
  try {
    await client.query(BEGIN);
    mark?.('begin');
    const value = await work(client);
    await client.query('COMMIT');
    mark?.('commit');
    return value;
  } catch (error) {
    await client.query('ROLLBACK').catch((failure: Error) => {
      broken = failure;
    });
    throw error;
  } finally {
    // A connection that was lost or couldn't roll back is closed, not reused. Its listener
    // stays, because more errors can follow.
    if (!broken) client.off('error', onLost);
    client.release(broken);
  }
}

/**
 * Applies the migrations this database doesn't have yet, all or none. An up-to-date database
 * is not locked, so a new server can start while the old one is still bowling.
 */
export async function migrate(pool: pg.Pool): Promise<void> {
  await inTransaction(pool, async (client) => {
    // Servers starting together take turns.
    await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`,
    );
    const { rows } = await client.query('SELECT coalesce(max(version), 0) AS version FROM schema_migrations');
    for (let version = rows[0].version + 1; version <= MIGRATIONS.length; version++) {
      await client.query(MIGRATIONS[version - 1]!);
      await client.query('INSERT INTO schema_migrations (version) VALUES ($1)', [version]);
    }
  });
}

/**
 * The parts of an error that are safe to log. PostgreSQL's `detail` can quote a whole row,
 * and a match_cycles row contains the secret seed.
 */
export function safeError(error: unknown) {
  if (!(error instanceof Error)) return { type: typeof error, message: 'Unknown error', stack: '' };
  const { code, constraint } = error as pg.DatabaseError;
  return { type: error.name, message: error.message, code, constraint, stack: error.stack ?? '' };
}
