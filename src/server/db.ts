import pg from 'pg';
import { SCHEMA } from './schema.js';

/** Any number, as long as every server uses the same one. */
const SCHEMA_LOCK = 7_310_001;

export function createPool(connectionString: string, extra: pg.PoolConfig = {}): pg.Pool {
  const pool = new pg.Pool({
    connectionString,
    max: 10,
    connectionTimeoutMillis: 5_000,
    lock_timeout: 5_000,
    // Without this, a connection that dies silently would stop the match forever.
    query_timeout: 10_000,
    // If a server freezes mid-transaction, its lock is released.
    idle_in_transaction_session_timeout: 10_000,
    ...extra,
  });
  // Without a listener, losing an idle connection would stop the server. The pool replaces it.
  pool.on('error', (error) => console.error('Lost a database connection:', safeError(error)));
  return pool;
}

/** Commits everything `work` does, or nothing. */
export async function inTransaction<T>(
  pool: pg.Pool,
  work: (client: pg.PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let broken: Error | undefined;
  // The pool only listens while a connection is idle. Without this, losing the connection
  // during a transaction would stop the server.
  const onLost = (error: Error) => {
    broken = error;
  };
  client.on('error', onLost);
  try {
    await client.query('BEGIN');
    const value = await work(client);
    await client.query('COMMIT');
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

export async function createTables(pool: pg.Pool): Promise<void> {
  await inTransaction(pool, async (client) => {
    // Two servers starting together would otherwise clash while creating the tables.
    await client.query('SELECT pg_advisory_xact_lock($1)', [SCHEMA_LOCK]);
    await client.query(SCHEMA);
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
