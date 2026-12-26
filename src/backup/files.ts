// Backup files. Each backup is a data file and a manifest. The manifest is written last, after the
// data file has been read back and checked, so a backup without one never happened.

import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import type { MatchId } from '../shared/types.js';
import { MATCH_IDS, type SmallTable, type Table } from './tables.js';

/** Its message is safe to show: it has no row, address or password. */
export class BackupError extends Error {}

export interface BallRange {
  /** The first and last seq that this file covers. `to` is below `from` if it has none. */
  from: number;
  to: number;
  rows: number;
  /** Where the next backup must start: after `to`, or earlier if older balls still wait for a line. */
  nextFrom: number;
  /** Every ball in the database at that moment, in this file or an earlier one. */
  total: number;
}

export interface Manifest {
  /** 1 for the first backup of its series. */
  number: number;
  /** When the database was created. Another one starts another series. */
  database: string;
  schemaVersion: number;
  /** The moment that the backup shows. */
  takenAt: string;
  sha256: string;
  bytes: number;
  rows: Record<SmallTable, number>;
  balls: Record<MatchId, BallRange>;
}

const fileName = (number: number, kind: 'jsonl.gz' | 'json') => `${String(number).padStart(4, '0')}.${kind}`;
export const dataPath = (series: string, number: number) => join(series, fileName(number, 'jsonl.gz'));

/** One row, as PostgreSQL wrote it. It isn't parsed, because a seed is too large for a JavaScript number. */
export interface Line {
  table: Table;
  json: string;
}

/** Writes the file under another name, checks it, and only then gives it its name and manifest. */
export async function writeBackup(
  series: string, lines: AsyncIterable<Line>, describe: () => Omit<Manifest, 'sha256' | 'bytes'>,
): Promise<Manifest> {
  await mkdir(series, { recursive: true });
  const unfinished = join(series, 'unfinished.jsonl.gz');
  try {
    const texts = async function* () {
      for await (const { table, json } of lines) yield `${table}\t${json}\n`;
    };
    await pipeline(Readable.from(texts()), createGzip({ level: 9 }), createWriteStream(unfinished, { flush: true }));
    const manifest = { ...describe(), sha256: await hashOf(unfinished), bytes: (await stat(unfinished)).size };
    await checkContents(unfinished, manifest);
    await rename(unfinished, dataPath(series, manifest.number));
    const draft = join(series, 'unfinished.json');
    await writeFile(draft, `${JSON.stringify(manifest, null, 2)}\n`, { flush: true });
    await rename(draft, join(series, fileName(manifest.number, 'json')));
    return manifest;
  } finally {
    await rm(unfinished, { force: true });
  }
}

export async function* readLines(path: string): AsyncGenerator<Line> {
  const file = createReadStream(path);
  const text = createGunzip();
  file.on('error', (error) => text.destroy(error));
  for await (const line of createInterface({ input: file.pipe(text), crlfDelay: Infinity })) {
    const tab = line.indexOf('\t');
    yield { table: line.slice(0, tab) as Table, json: line.slice(tab + 1) };
  }
}

async function hashOf(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

/** Reads the file back: as many rows as the database had, and each match centre's balls in order. */
async function checkContents(path: string, { rows, balls, number }: Manifest): Promise<void> {
  const counts: Partial<Record<string, number>> = {};
  const last: Partial<Record<string, number>> = {};
  for await (const { table, json } of readLines(path)) {
    const row = JSON.parse(json) as { match_id: MatchId; seq: number };
    const key = table === 'balls' ? `balls of ${row.match_id}` : table;
    counts[key] = (counts[key] ?? 0) + 1;
    if (table !== 'balls') continue;
    const { from, to } = balls[row.match_id];
    if (row.seq < from || row.seq > to || row.seq <= (last[key] ?? 0)) throw new BackupError(`Backup ${number} has a ball out of place.`);
    last[key] = row.seq;
  }
  const wanted = { ...rows, ...Object.fromEntries(MATCH_IDS.map((id) => [`balls of ${id}`, balls[id].rows])) };
  for (const [key, count] of Object.entries(wanted)) {
    if ((counts[key] ?? 0) !== count) throw new BackupError(`Backup ${number} has ${counts[key] ?? 0} rows of ${key}, not ${count}.`);
  }
}

/** The successful backups of one series, oldest first, after checking every file. */
export async function readSeries(series: string): Promise<Manifest[]> {
  const names = (await readdir(series)).filter((name) => /^\d{4}\.json$/.test(name)).sort();
  const manifests: Manifest[] = [];
  for (const [index, name] of names.entries()) {
    const manifest = JSON.parse(await readFile(join(series, name), 'utf8')) as Manifest;
    const { number } = manifest;
    const before = manifests.at(-1);
    if (number !== index + 1) throw new BackupError(`Backup ${index + 1} is missing.`);
    const sha256 = await hashOf(dataPath(series, number)).catch(() => null);
    if (sha256 !== manifest.sha256) throw new BackupError(`The file of backup ${number} is ${sha256 ? 'damaged' : 'missing'}.`);
    if (before && before.database !== manifest.database) throw new BackupError(`Backup ${number} is of another database.`);
    for (const id of MATCH_IDS) {
      const { from } = manifest.balls[id];
      if (from > (before ? before.balls[id].nextFrom : 1)) throw new BackupError(`Balls are missing between backups ${number - 1} and ${number}.`);
    }
    manifests.push(manifest);
  }
  return manifests;
}

/** The newest series with a successful backup, or null. */
export async function latestSeries(root: string): Promise<string | null> {
  const names = await readdir(root).catch(() => []);
  for (const name of names.filter((each) => each.startsWith('series-')).sort().reverse()) {
    const files = await readdir(join(root, name));
    if (files.some((file) => /^\d{4}\.json$/.test(file))) return join(root, name);
  }
  return null;
}
