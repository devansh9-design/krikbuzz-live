// One backup of a database (SPEC section 5). It only ever reads from it.

import { join } from 'node:path';
import type pg from 'pg';
import type { MatchId } from '../shared/types.js';
import { BackupError, latestSeries, readSeries, writeBackup, type BallRange, type Line, type Manifest } from './files.js';
import { inSnapshot, keyOf, MATCH_IDS, SMALL, STILL_WAITING, type SmallTable } from './tables.js';

/** Balls in one query. Small, so that the live database is never busy for long. */
const PAGE = 2000;

export interface BackupResult {
  series: string;
  manifest: Manifest;
  isNewSeries: boolean;
}

/** Continues the newest series of this database, or starts one. `isFull` always starts one. */
export function backup(pool: pg.Pool, root: string, { isFull = false, now = new Date() } = {}): Promise<BackupResult> {
  return inSnapshot(pool, async (client) => {
    const { rows: [origin] } = await client.query(
      `SELECT to_jsonb(min(applied_at)) AS database, max(version) AS version, to_jsonb(now()) AS at FROM schema_migrations`,
    );
    const newest = isFull ? null : await latestSeries(root);
    const earlier = newest ? await readSeries(newest) : [];
    const continues = earlier.at(-1)?.database === origin.database;
    const before = continues ? earlier.at(-1)! : null;
    const series = continues ? newest! : join(root, `series-${now.toISOString().replace(/\D/g, '').slice(0, 17)}`);

    const balls = {} as Record<MatchId, BallRange>;
    for (const id of MATCH_IDS) balls[id] = await rangeOf(client, id, before?.balls[id] ?? null);
    const rows = {} as Record<SmallTable, number>;

    async function* lines(): AsyncGenerator<Line> {
      for (const table of SMALL) {
        const found = await client.query(`SELECT to_jsonb(t)::text AS json FROM ${table} t ORDER BY ${keyOf(table).join(', ')}`);
        rows[table] = found.rows.length;
        for (const { json } of found.rows) yield { table, json };
      }
      for (const id of MATCH_IDS) {
        for (let since = balls[id].from - 1; ;) {
          const found = await client.query(
            `SELECT seq, to_jsonb(b)::text AS json FROM balls b WHERE match_id = $1 AND seq > $2 ORDER BY seq LIMIT ${PAGE}`, [id, since],
          );
          for (const { json } of found.rows) yield { table: 'balls', json };
          if (found.rows.length < PAGE) break;
          since = Number(found.rows.at(-1).seq);
        }
      }
    }
    const manifest = await writeBackup(series, lines(), () => ({
      number: (before?.number ?? 0) + 1, database: origin.database, schemaVersion: origin.version, takenAt: origin.at, rows, balls,
    }));
    return { series, manifest, isNewSeries: !continues };
  });
}

async function rangeOf(client: pg.PoolClient, id: MatchId, before: BallRange | null): Promise<BallRange> {
  const from = before?.nextFrom ?? 1;
  const { rows: [row] } = await client.query(
    `SELECT count(*) AS total, count(*) FILTER (WHERE seq >= $2) AS rows, coalesce(max(seq), 0) AS last,
       min(seq) FILTER (WHERE ${STILL_WAITING}) AS waiting
     FROM balls WHERE match_id = $1`, [id, from],
  );
  const [total, count, last] = [Number(row.total), Number(row.rows), Number(row.last)];
  // Balls are never deleted. Fewer than before means that this isn't the database it says it is.
  if (before && (total < before.total || last < before.to)) throw new BackupError(`${id} has fewer balls than in the last backup. Use --full to start a new series.`);
  return { from, to: last, rows: count, nextFrom: row.waiting === null ? last + 1 : Number(row.waiting), total };
}
