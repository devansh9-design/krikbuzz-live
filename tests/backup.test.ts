// Backups, restoring them, and comparing the copy with the live database (SPEC section 5).

import { execFileSync } from 'node:child_process';
import { appendFile, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { backup } from '../src/backup/backup.js';
import { compare } from '../src/backup/compare.js';
import { dataPath, latestSeries } from '../src/backup/files.js';
import { continueAfterLoss, restore } from '../src/backup/restore.js';
import { inSnapshot, LOAD_ORDER } from '../src/backup/tables.js';
import { openCommentaryStore } from '../src/server/commentary-store.js';
import { ConfigError, databaseSettings, restoreDatabaseUrls } from '../src/server/config.js';
import { createLimit } from '../src/server/limit.js';
import { openStores, type MatchStores } from '../src/server/store.js';
import { addFans, bowlNext, newTestPool, SCHEMA, wipe } from './helpers.js';

const COPY = `${SCHEMA}_copy`;
const live = newTestPool();
const copy = newTestPool({ options: `-c search_path=${COPY} -c synchronous_commit=off` });
let root: string;
let stores: MatchStores;

const emptyCopy = () => live.query(`DROP SCHEMA IF EXISTS ${COPY} CASCADE; CREATE SCHEMA ${COPY}`);
const lines = openCommentaryStore(live, createLimit());
const addLines = (seqs: number[]) => lines.saveAi(seqs.map((seq) => ({ matchId: 'demo', seq, line: `Größe "${seq}" \\ 🏏` })));
async function bowl(count: number): Promise<number> {
  let seq = 0;
  for (let n = 0; n < count; n++) ({ seq } = await bowlNext(stores.demo));
  return seq;
}
/** Every row of every table, exactly as PostgreSQL has it. */
async function everything(pool: pg.Pool) {
  const all: Record<string, string[]> = {};
  for (const table of LOAD_ORDER) {
    const { rows } = await pool.query(`SELECT to_jsonb(t)::text AS row FROM ${table} t`);
    all[table] = rows.map(({ row }) => row as string).sort();
  }
  return all;
}
const failed = (checks: { what: string; passed: boolean }[]) => checks.filter(({ passed }) => !passed).map(({ what }) => what);

beforeAll(async () => {
  await wipe(live);
});
beforeEach(async () => {
  await rm(root ?? 'nothing', { recursive: true, force: true });
  root = await mkdtemp(join(tmpdir(), 'krikbuzz-backup-'));
  await wipe(live);
  await emptyCopy();
  stores = await openStores(live);
  const fans = await addFans(live, 'Asha', 'Zoë "Z" O\'Neil');
  await bowl(300);
  for (const [index, fan] of fans.entries()) {
    await live.query(
      `INSERT INTO predictions (user_id, match_id, cycle_no, innings, over_no, bucket, status, points)
       VALUES ($1, 'demo', 1, 1, 1, '6-10', 'scored', $2), ($1, 'demo', 1, 1, 2, '0-5', 'scored', 3), ($1, 'demo', 1, 2, 20, '0-5', 'pending', NULL)`,
      [fan.id, index ? 0 : 10],
    );
  }
  await live.query(
    `INSERT INTO chat_messages (match_id, user_id, text, status, moderated_by) VALUES ('demo', $1, E'Tab\\t and\\nnew line, 🏏 <b>', 'visible', 'ai'), ('demo', $1, 'wait', 'pending', NULL)`,
    [fans[0]!.id],
  );
  await live.query(`INSERT INTO ai_usage VALUES (current_date, 'ask', 'question', 3)`);
}, 60_000);
afterAll(async () => {
  await live.query(`DROP SCHEMA IF EXISTS ${COPY} CASCADE`);
  await Promise.all([live.end(), copy.end()]);
  await rm(root, { recursive: true, force: true });
});

describe('a series of backups', () => {
  it('restores the live database exactly: after a skipped day, a failed export and late lines', async () => {
    await addLines(Array.from({ length: 280 }, (_, index) => index + 1));
    const first = await backup(live, root);
    expect(first.isNewSeries).toBe(true);
    // Balls 281 to 300 still wait for a line, so they are exported again.
    expect(first.manifest.balls.demo).toEqual({ from: 1, to: 300, rows: 300, nextFrom: 281, total: 300 });

    // Two "days" of play. On the first, the export fails halfway.
    await bowl(50);
    await addLines([281, 283, 300, 310]);
    const broken = { connect: async () => {
      const client = await live.connect();
      const query = client.query.bind(client) as (...args: unknown[]) => Promise<unknown>;
      return Object.assign(Object.create(client), {
        query: (text: string, values?: unknown[]) => (/AS json FROM balls/.test(text) ? Promise.reject(new Error('Lost the connection')) : query(text, values)),
      });
    } } as unknown as pg.Pool;
    await expect(backup(broken, root)).rejects.toThrow('Lost the connection');
    expect((await readdir(first.series)).sort()).toEqual(['0001.json', '0001.jsonl.gz']);

    await bowl(400);
    await addLines([282, 700]);
    const second = await backup(live, root);
    expect(second).toMatchObject({ series: first.series, isNewSeries: false });
    expect(second.manifest.balls.demo).toEqual({ from: 281, to: 750, rows: 470, nextFrom: 284, total: 750 });

    expect((await restore(copy, first.series)).number).toBe(2);
    expect(await everything(copy)).toEqual(await everything(live));
    expect(failed(await compare(copy, live))).toEqual([]);
    // The copy works as a database: the next chat message and ball fit.
    const restored = await openStores(copy);
    expect((await bowlNext(restored.demo)).seq).toBe(751);
    const { rows } = await copy.query(`INSERT INTO chat_messages (match_id, user_id, text, status) SELECT 'demo', id, 'x', 'pending' FROM users LIMIT 1 RETURNING id`);
    expect(Number(rows[0].id)).toBe(3);
  }, 60_000);

  it('matches the live database after it has moved on, and notices any difference', async () => {
    await addLines([1, 2, 3]);
    const { series } = await backup(live, root);
    await restore(copy, series);
    await bowl(200);
    await addLines([4, 200, 400]);
    await live.query(`UPDATE predictions SET status = 'scored', points = 0 WHERE status = 'pending'`);
    await live.query(`UPDATE chat_messages SET status = 'blocked', moderated_by = 'local' WHERE status = 'pending'`);
    await addFans(live, 'Late');
    expect(failed(await compare(copy, live))).toEqual([]);

    const changes: [string, RegExp][] = [
      [`UPDATE balls SET striker = 'Someone else' WHERE seq = 77`, /what happened/],
      [`UPDATE balls SET commentary = 'Another' WHERE seq = 2`, /final line/],
      [`DELETE FROM balls WHERE seq = 150`, /balls up to/],
      [`UPDATE predictions SET points = 3 WHERE points = 10`, /leaderboard/],
      [`UPDATE matches SET score = score + 1 WHERE id = 'demo'`, /score after/],
      [`UPDATE match_cycles SET seed = seed + 1`, /match_cycles/],
      [`UPDATE users SET name = 'Other' WHERE name = 'Asha'`, /users/],
      [`UPDATE chat_messages SET text = 'Other' WHERE status = 'visible'`, /chat_messages/],
    ];
    for (const [change, expected] of changes) {
      await emptyCopy();
      await restore(copy, series);
      await copy.query(change);
      expect(failed(await compare(copy, live)).join(), change).toMatch(expected);
    }
  }, 90_000);

  it('starts a new series for a new database, and when asked', async () => {
    const first = await backup(live, root);
    await wipe(live);
    stores = await openStores(live);
    await bowl(5);
    const other = await backup(live, root);
    expect(other).toMatchObject({ isNewSeries: true, manifest: { number: 1 } });
    expect(other.series).not.toBe(first.series);
    const full = await backup(live, root, { isFull: true });
    expect(full.isNewSeries).toBe(true);
    expect(await latestSeries(root)).toBe(full.series);
  }, 30_000);
});

describe('refusing', () => {
  it('never changes the live database', async () => {
    const before = await everything(live);
    for (const change of ['DELETE FROM balls', `UPDATE users SET name = 'x'`, 'CREATE TABLE t ()', 'TRUNCATE chat_messages']) {
      await expect(inSnapshot(live, (client) => client.query(change))).rejects.toThrow(/read-only transaction/);
    }
    await backup(live, root);
    expect(await everything(live)).toEqual(before);
  });

  it('restores nothing from damaged, missing or incomplete files, or into a database that is in use', async () => {
    const { series } = await backup(live, root);
    await bowl(20);
    await backup(live, root);
    const [data, manifest] = [dataPath(series, 1), join(series, '0001.json')];
    const [goodData, goodManifest] = [await readFile(data), await readFile(manifest, 'utf8')];
    const isUntouched = async () => expect((await copy.query(`SELECT count(*)::int AS n FROM pg_tables WHERE schemaname = '${COPY}'`)).rows[0].n).toBe(0);

    await appendFile(data, 'x');
    await expect(restore(copy, series)).rejects.toThrow('The file of backup 1 is damaged.');
    // And no backup is added to a broken series.
    await expect(backup(live, root)).rejects.toThrow('damaged');
    await rm(data);
    await expect(restore(copy, series)).rejects.toThrow('The file of backup 1 is missing.');
    await writeFile(data, goodData);
    await rm(manifest);
    await expect(restore(copy, series)).rejects.toThrow('Backup 1 is missing.');
    const parsed = JSON.parse(goodManifest);
    parsed.balls.demo.nextFrom = 0;
    await writeFile(manifest, JSON.stringify(parsed));
    await expect(restore(copy, series)).rejects.toThrow('Balls are missing between backups 1 and 2.');
    await isUntouched();

    await writeFile(manifest, goodManifest);
    await restore(copy, series);
    await expect(restore(copy, series)).rejects.toThrow('not empty');
  }, 30_000);

  it('can only restore on this computer, into a database of its own', () => {
    const env = { DATABASE_URL: 'postgresql://u:p@db.example.com/postgres', TEST_DATABASE_URL: 'postgresql://u:p@localhost:5432/krikbuzz_test' };
    expect(restoreDatabaseUrls(env)).toMatchObject({ target: 'postgresql://u:p@localhost:5432/krikbuzz_restore' });
    expect(() => restoreDatabaseUrls({ ...env, TEST_DATABASE_URL: 'postgresql://u:p@db.example.com/x_test' })).toThrow(ConfigError);
    expect(() => restoreDatabaseUrls({ ...env, DATABASE_URL: 'postgresql://u:p@localhost/krikbuzz_restore' })).toThrow('must not name');
    const settings = () => databaseSettings({ BACKUP_DATABASE_URL: 'postgresql://u:secret@h/x?sslmode=disable' }, 'BACKUP_DATABASE_URL');
    expect(settings).toThrow(/^BACKUP_DATABASE_URL must not/);
    expect(settings).not.toThrow(/secret/);
  });

  it('keeps the backups and their address out of Git', () => {
    for (const path of ['.env.backup', 'backups/series-1/0001.jsonl.gz', 'backups/series-1/0001.json']) {
      expect(execFileSync('git', ['check-ignore', path], { encoding: 'utf8' }).trim()).toBe(path);
    }
    expect(execFileSync('git', ['ls-files', 'backups', '.env.backup', '.env'], { encoding: 'utf8' })).toBe('');
  });
});

it('takes over after a loss with a new match, and never repeats a seq that was sent', async () => {
  const { series, manifest } = await backup(live, root);
  // Bowled and sent after the backup, then lost.
  const lost = await bowl(400);
  await restore(copy, series);
  const skipped = await continueAfterLoss(copy, manifest.takenAt, new Date(Date.parse(manifest.takenAt) + 24 * 60 * 60 * 1000));
  // A day has 34,560 balls.
  expect(skipped).toBeGreaterThan(300 + 34_560);
  expect(skipped).toBeGreaterThan(lost);
  const restored = await openStores(copy);
  const ball = await bowlNext(restored.demo);
  expect(ball).toMatchObject({ seq: skipped + 1, innings: 1, over: 1 });
  expect((await restored.demo.getBalls(299, 10)).map(({ seq }) => seq)).toEqual([300, skipped + 1]);
  await restored.demo.settle();
  expect((await copy.query(`SELECT count(*)::int AS n FROM predictions WHERE status = 'pending'`)).rows[0].n).toBe(0);
  // And it can be backed up again.
  expect((await backup(copy, root)).manifest).toMatchObject({ number: 2, balls: { demo: { to: skipped + 1, total: 301 } } });
}, 30_000);
