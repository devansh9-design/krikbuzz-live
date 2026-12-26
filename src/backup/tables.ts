// What a backup holds, and in which order it can be loaded.

import type pg from 'pg';
import type { MatchId } from '../shared/types.js';

export const MATCH_IDS: readonly MatchId[] = ['demo', 'sandbox'];

/** Exported in full each time, because they are small. A table comes after those it refers to. */
export const SMALL_TABLES = {
  users: ['id'],
  matches: ['id'],
  match_cycles: ['match_id', 'cycle_no'],
  predictions: ['id'],
  chat_messages: ['id'],
  ai_usage: ['day', 'feature', 'part'],
} as const;
export type SmallTable = keyof typeof SMALL_TABLES;
export const SMALL = Object.keys(SMALL_TABLES) as SmallTable[];
export type Table = SmallTable | 'balls';
/** `balls` refers to `match_cycles`. */
export const LOAD_ORDER: readonly Table[] = ['users', 'matches', 'match_cycles', 'balls', 'predictions', 'chat_messages', 'ai_usage'];
export const keyOf = (table: Table): readonly string[] => (table === 'balls' ? ['match_id', 'seq'] : SMALL_TABLES[table]);

/** A ball that may still get a line. All others never change again. Same rule as commentary-store.ts. */
export const STILL_WAITING = `commentary_source IS DISTINCT FROM 'ai' AND commentary_attempts < 5`;

/**
 * Everything `work` reads is from one moment. PostgreSQL itself refuses any change, so this can
 * be used on the live database.
 */
export async function inSnapshot<T>(pool: pg.Pool, work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  client.on('error', () => undefined);
  try {
    await client.query('BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    const { rows } = await client.query('SHOW transaction_read_only');
    if (rows[0].transaction_read_only !== 'on') throw new Error('The connection is not read-only, so nothing was read.');
    // Times are then written the same way whichever database they come from.
    await client.query(`SET LOCAL TimeZone = 'UTC'`);
    return await work(client);
  } finally {
    // Nothing can have changed. Closing the connection also ends the transaction.
    client.release(true);
  }
}
