// Loads a series of backups into an empty database on this computer (SPEC section 5).

import type pg from 'pg';
import { inTransaction, migrate, type Queryable } from '../server/db.js';
import { MIGRATIONS } from '../server/schema.js';
import { openStore } from '../server/store.js';
import { BackupError, dataPath, readLines, readSeries, type Manifest } from './files.js';
import { keyOf, LOAD_ORDER, MATCH_IDS, SMALL, type Table } from './tables.js';

const ROWS_AT_ONCE = 1000;
const BALL_MS = 2500;

/** The database must be empty. Every file is checked before anything is written. */
export async function restore(pool: pg.Pool, series: string): Promise<Manifest> {
  const manifests = await readSeries(series);
  const last = manifests.at(-1);
  if (!last) throw new BackupError('There is no successful backup to restore.');
  if (last.schemaVersion > MIGRATIONS.length) throw new BackupError('The backup is from a newer version of this program.');
  await migrate(pool);
  const { rows: [found] } = await pool.query('SELECT (SELECT count(*) FROM matches) + (SELECT count(*) FROM users) AS count');
  if (Number(found.count) > 0) throw new BackupError('The database to restore into is not empty. Nothing was changed.');

  await inTransaction(pool, async (client) => {
    // The newest file has every row of the small tables. Balls are in all of them, and newer rows
    // replace older ones.
    for (const table of LOAD_ORDER) {
      const files = table === 'balls' ? manifests : [last];
      for (const { number } of files) await load(client, table, dataPath(series, number));
    }
    await client.query(`SELECT setval(pg_get_serial_sequence('chat_messages', 'id'), greatest(max(id), 1), max(id) IS NOT NULL) FROM chat_messages`);
    // So that a later backup of this copy continues the same history.
    await client.query('UPDATE schema_migrations SET applied_at = $1 WHERE version = 1', [last.database]);
  });
  await checkCounts(pool, last);
  await pool.query('ANALYZE');
  return last;
}

async function load(client: pg.PoolClient, table: Table, path: string): Promise<void> {
  let rows: string[] = [];
  let statement = '';
  const save = async () => {
    if (rows.length > 0) await client.query(statement, [`[${rows.join(',')}]`]);
    rows = [];
  };
  for await (const line of readLines(path)) {
    if (line.table !== table) continue;
    // The names of the columns that existed when the backup was made. Newer ones get their default.
    if (!statement) statement = insertOf(table, Object.keys(JSON.parse(line.json) as object));
    rows.push(line.json);
    if (rows.length === ROWS_AT_ONCE) await save();
  }
  await save();
}

function insertOf(table: Table, columns: string[]): string {
  if (!columns.every((name) => /^[a-z_0-9]+$/.test(name))) throw new BackupError('A backup file has a column name that is not allowed.');
  const names = columns.join(', ');
  const key = keyOf(table);
  const others = columns.filter((name) => !key.includes(name));
  return `INSERT INTO ${table} (${names}) OVERRIDING SYSTEM VALUE
    SELECT ${names} FROM jsonb_populate_recordset(NULL::${table}, $1::jsonb)
    ON CONFLICT (${key.join(', ')}) DO UPDATE SET ${others.map((name) => `${name} = excluded.${name}`).join(', ')}`;
}

async function checkCounts(db: Queryable, { rows, balls }: Manifest): Promise<void> {
  for (const table of SMALL) {
    const { rows: [found] } = await db.query(`SELECT count(*) AS count FROM ${table}`);
    if (Number(found.count) !== rows[table]) throw new BackupError(`The restored database has ${found.count} rows of ${table}, not ${rows[table]}.`);
  }
  for (const id of MATCH_IDS) {
    const { rows: [found] } = await db.query('SELECT count(*) AS count, coalesce(max(seq), 0) AS last FROM balls WHERE match_id = $1', [id]);
    if (Number(found.count) !== balls[id].total || Number(found.last) !== balls[id].to) {
      throw new BackupError(`The restored database has ${found.count} balls of ${id}, not ${balls[id].total}.`);
    }
  }
}

/**
 * Prepares a restored database to take over after the live one was lost. Balls bowled since the
 * backup are gone, but their numbers were already sent, so `seq` goes on well beyond them, in a
 * new match. Returns the last seq that is skipped.
 */
export async function continueAfterLoss(pool: pg.Pool, takenAt: string, now = new Date()): Promise<number> {
  const bowledSince = Math.max(0, now.getTime() - Date.parse(takenAt)) / BALL_MS;
  // Twice as many as can have been bowled, and some more.
  const skip = Math.ceil((2 * bowledSince) / 1000) * 1000 + 10_000;
  const { rows } = await pool.query(
    `UPDATE matches SET last_seq = last_seq + $1, status = 'completed' WHERE id = 'demo' RETURNING last_seq`, [skip],
  );
  // The match that was cut off has no result. Its open predictions can't be settled fairly.
  await pool.query(
    `UPDATE predictions SET status = 'void', points = 0
     WHERE match_id = 'demo' AND status = 'pending' AND cycle_no = (SELECT cycle_no FROM matches WHERE id = 'demo')`,
  );
  const store = await openStore(pool);
  await store.start({ seed: undefined, scenario: 'standard' });
  return Number(rows[0].last_seq);
}
