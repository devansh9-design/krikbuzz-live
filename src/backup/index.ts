// npm run backup | restore | compare. See "Backup and restore" in README.md. Nothing printed here
// has an address, a password, an email or a row of the database.

import { readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import type pg from 'pg';
import { ConfigError, databaseSettings, restoreDatabaseUrls } from '../server/config.js';
import { createPool } from '../server/db.js';
import { backup } from './backup.js';
import { compare } from './compare.js';
import { BackupError, latestSeries, readSeries } from './files.js';
import { continueAfterLoss, restore } from './restore.js';
import { MATCH_IDS, SMALL } from './tables.js';

const ROOT = resolve('backups');
const VARIABLE = 'BACKUP_DATABASE_URL';
/** One connection, and time for a large table on a small server. */
const SLOW: pg.PoolConfig = { max: 1, query_timeout: 120_000, connectionTimeoutMillis: 20_000 };

function loadSettings(): void {
  for (const file of ['.env', '.env.backup']) {
    try {
      process.loadEnvFile(file);
    } catch {
      // The variables may be set another way. If they aren't, the settings say so.
    }
  }
  if (process.env.DATABASE_CA_CERT) return;
  try {
    process.env.DATABASE_CA_CERT = readFileSync('supabase-ca.crt', 'utf8');
  } catch {
    // Only needed for Supabase.
  }
}

/** The live database. Everything that uses it goes through inSnapshot(), which is read-only. */
function livePool(): pg.Pool {
  const { url, ssl } = databaseSettings(process.env, VARIABLE);
  return createPool(url, { ...SLOW, ssl, application_name: 'krikbuzz_backup' });
}

const megabytes = (bytes: number) => `${(bytes / 1e6).toFixed(2)} MB`;

async function runBackup(isFull: boolean): Promise<void> {
  const pool = livePool();
  try {
    const { series, manifest, isNewSeries } = await backup(pool, ROOT, { isFull });
    console.log(`Backup ${manifest.number}${isNewSeries ? ', the first of a new series,' : ''} is complete and checked: ${relative('.', series)}, ${megabytes(manifest.bytes)}.`);
    for (const id of MATCH_IDS) {
      const { from, to, rows, total, nextFrom } = manifest.balls[id];
      console.log(`  ${id}: ${rows} balls${rows ? ` (seq ${from} to ${to})` : ''}, ${total} in all backups. The next one starts at seq ${nextFrom}.`);
    }
    console.log(`  Also ${SMALL.map((table) => `${manifest.rows[table]} ${table}`).join(', ')}.`);
  } finally {
    await pool.end();
  }
}

async function runRestore(isAfterLoss: boolean): Promise<void> {
  const { server, target, name } = restoreDatabaseUrls();
  const series = await latestSeries(ROOT);
  if (!series) throw new BackupError('There is no successful backup to restore.');
  // Before the last restored copy is removed.
  await readSeries(series);
  const admin = createPool(server, { max: 1, query_timeout: 120_000 });
  try {
    // Only ever this one, which nothing else uses.
    await admin.query(`DROP DATABASE IF EXISTS ${name}`);
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
  const pool = createPool(target, { max: 2, query_timeout: 120_000 });
  try {
    const { number, takenAt, balls } = await restore(pool, series);
    console.log(`Restored ${number} backup${number === 1 ? '' : 's'} into the local database ${name}: ${balls.demo.total} demo balls, up to seq ${balls.demo.to}, as at ${takenAt}.`);
    if (isAfterLoss) console.log(`Ready to take over: a new match starts after seq ${await continueAfterLoss(pool, takenAt)}.`);
  } finally {
    await pool.end();
  }
}

async function runCompare(): Promise<boolean> {
  const restored = createPool(restoreDatabaseUrls().target, { max: 1, query_timeout: 120_000 });
  const live = livePool();
  try {
    const checks = await compare(restored, live);
    for (const { what, restored: ours, live: theirs, passed } of checks) {
      const values = /[0-9a-f]{16}/.test(ours) ? (passed ? 'same hashes' : 'different hashes') : passed ? ours : `restored ${ours}, live ${theirs}`;
      console.log(`${passed ? 'ok  ' : 'FAIL'} ${what}: ${values}`);
    }
    const passed = checks.every((check) => check.passed);
    console.log(passed ? 'PASS' : 'FAIL');
    return passed;
  } finally {
    await Promise.all([restored.end(), live.end()]);
  }
}

const HINTS: Record<string, string> = {
  ECONNREFUSED: 'PostgreSQL is not running there.',
  ENOTFOUND: 'Its host was not found.',
  '28P01': 'The user name or password was refused.',
  '3D000': 'The database does not exist. Run "npm run restore" first.',
  '55006': 'Something else is using the database krikbuzz_restore. Close it and try again.',
  SELF_SIGNED_CERT_IN_CHAIN: 'Its certificate could not be checked. Put its root certificate in supabase-ca.crt.',
};

const [command, ...flags] = process.argv.slice(2);
const started = Date.now();
try {
  const allowed = command === 'backup' ? ['--full'] : command === 'restore' ? ['--after-loss'] : [];
  if (flags.some((flag) => !allowed.includes(flag))) throw new BackupError(`Unknown option. ${allowed.length ? `Use ${allowed[0]} or none.` : 'This command has none.'}`);
  loadSettings();
  let passed = true;
  if (command === 'backup') await runBackup(flags.includes('--full'));
  else if (command === 'restore') await runRestore(flags.includes('--after-loss'));
  else if (command === 'compare') passed = await runCompare();
  else throw new BackupError('Use npm run backup, npm run restore or npm run compare.');
  console.log(`Took ${((Date.now() - started) / 1000).toFixed(1)} s.`);
  process.exitCode = passed ? 0 : 1;
} catch (error) {
  // Other messages could quote a host name or a row.
  const code = String((error as { code?: unknown } | null)?.code ?? 'no code');
  const isSafe = error instanceof BackupError || error instanceof ConfigError;
  console.error(`FAILED: ${isSafe ? error.message : `${HINTS[code] ?? 'A database or file error.'} (${code})`}`);
  process.exitCode = 1;
}
