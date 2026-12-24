import type pg from 'pg';
import { testDatabaseUrl } from '../src/server/config.js';
import { createPool } from '../src/server/db.js';

try {
  process.loadEnvFile('.env');
} catch {
  // The variables may be set another way. If they aren't, testDatabaseUrl says so.
}

export const newTestPool = (): pg.Pool => createPool(testDatabaseUrl());

/** Deletes everything in the test database. Checks the live connection, not only the URL. */
export async function wipe(pool: pg.Pool): Promise<void> {
  const { rows } = await pool.query('SELECT current_database() AS name');
  if (!/(^|_)test($|_)/.test(rows[0].name)) throw new Error('Refusing to wipe a non-test database');
  await pool.query('DROP TABLE IF EXISTS balls, match_cycles, matches');
}
