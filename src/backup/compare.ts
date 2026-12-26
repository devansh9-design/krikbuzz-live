// Compares a restored copy with the live database (SPEC section 5). The live one has moved on
// since the backup, so everything is compared as it was then: what can't change must be the same,
// and the rest may only have moved forward.

import type pg from 'pg';
import { EXACT_POINTS } from '../shared/predictions.js';
import { addBall, newScoreboard, type ScoringFacts } from '../shared/scoreboard.js';
import { inSnapshot, keyOf, MATCH_IDS, SMALL, STILL_WAITING, type SmallTable } from './tables.js';

export interface Check {
  what: string;
  restored: string;
  live: string;
  passed: boolean;
}

/** Balls whose hashes are compared at once. */
const PART = 5000;
/** The columns of a ball that can change after it was bowled. */
const LINE_COLUMNS = `'{commentary,commentary_source,commentary_attempts,commentary_retry_at}'::text[]`;

type Row = Record<string, unknown>;

export function compare(restoredPool: pg.Pool, livePool: pg.Pool): Promise<Check[]> {
  return inSnapshot(restoredPool, (restored) => inSnapshot(livePool, (live) => compareAt(restored, live)));
}

async function compareAt(restored: pg.PoolClient, live: pg.PoolClient): Promise<Check[]> {
  const checks: Check[] = [];
  const add = (what: string, ours: unknown, theirs: unknown, passed = ours === theirs) =>
    checks.push({ what, restored: String(ours), live: String(theirs), passed });
  const both = async <T>(read: (client: pg.PoolClient) => Promise<T>) => [await read(restored), await read(live)] as const;

  const [ourOrigin, theirOrigin] = await both(originOf);
  add('Same database', ourOrigin, theirOrigin);

  const ours = {} as Record<SmallTable, Row[]>;
  const theirs = {} as Record<SmallTable, Row[]>;
  for (const table of SMALL) [ours[table], theirs[table]] = await both((client) => rowsOf(client, table));

  for (const id of MATCH_IDS) {
    const { rows: [end] } = await restored.query(
      `SELECT coalesce(max(seq), 0) AS last, min(seq) FILTER (WHERE ${STILL_WAITING}) AS waiting FROM balls WHERE match_id = $1`, [id],
    );
    const last = Number(end.last);
    const settled = end.waiting === null ? last : Number(end.waiting) - 1;
    const [mine, other] = await both((client) => ballsUpTo(client, id, last, settled));
    add(`${id}: balls up to the backup`, mine.count, other.count);
    add(`${id}: highest seq of those`, mine.last, other.last);
    add(`${id}: what happened on each ball`, mine.facts, other.facts);
    add(`${id}: lines of the ${mine.settled} balls with a final line`, mine.lines, other.lines);

    const [score, liveScore] = [storedScore(ours.matches, id), await scoreFrom(live, id, last, ours.matches)];
    add(`${id}: score after the last ball`, score, liveScore);
    const [board, liveBoard] = leaderboards(ours.predictions, theirs.predictions, id);
    add(`${id}: leaderboard, fans with points`, board.size, liveBoard.size, same(board, liveBoard));
  }

  for (const table of SMALL) {
    if (table === 'matches') continue;
    const now = new Map(theirs[table].map((row) => [keyText(table, row), row]));
    const unchanged = ours[table].filter((row) => {
      const other = now.get(keyText(table, row));
      return other !== undefined && mayFollow(table, row, other);
    });
    add(`${table}: rows found unchanged, or only moved on`, ours[table].length, unchanged.length);
  }
  return checks;
}

async function originOf(client: pg.PoolClient): Promise<string> {
  const { rows } = await client.query('SELECT to_jsonb(min(applied_at)) AS at FROM schema_migrations');
  return rows[0].at;
}

async function rowsOf(client: pg.PoolClient, table: SmallTable): Promise<Row[]> {
  // Whole numbers as text, because a seed doesn't fit in a JavaScript number.
  const { rows } = await client.query(
    `SELECT (SELECT jsonb_object_agg(key, value) FROM jsonb_each_text(to_jsonb(t))) AS row FROM ${table} t`,
  );
  return rows.map(({ row }) => row as Row);
}

const keyText = (table: SmallTable, row: Row) => keyOf(table).map((column) => row[column]).join(' ');

/** Whether the live row can be the same one, some time later. */
function mayFollow(table: SmallTable, before: Row, after: Row): boolean {
  const changes = Object.keys(before).filter((column) => before[column] !== after[column]);
  if (changes.length === 0) return true;
  const only = (...columns: string[]) => changes.every((column) => columns.includes(column));
  if (table === 'predictions') return before.status === 'pending' && only('status', 'points');
  if (table === 'chat_messages') return before.status === 'pending' && only('status', 'moderated_by');
  if (table === 'match_cycles') return before.result === null && only('result', 'ended_at');
  if (table === 'ai_usage') return only('requests') && Number(after.requests) > Number(before.requests);
  // Only the admin's row changes, at startup.
  return table === 'users' && before.role === 'admin' && only('password_hash', 'role', 'name');
}

/** Hashes are made inside each database, so the balls themselves aren't sent. */
async function ballsUpTo(client: pg.PoolClient, id: string, last: number, settled: number) {
  const { rows } = await client.query(
    `SELECT count(*)::int AS count, max(seq)::text AS last, (count(*) FILTER (WHERE seq <= $3))::int AS settled,
       md5(string_agg(md5((to_jsonb(b) - ${LINE_COLUMNS})::text), '' ORDER BY seq)) AS facts,
       md5(string_agg(md5(concat_ws('|', commentary, commentary_source, commentary_attempts)), '' ORDER BY seq) FILTER (WHERE seq <= $3)) AS lines
     FROM balls b WHERE match_id = $1 AND seq <= $2 GROUP BY (seq - 1) / ${PART} ORDER BY min(seq)`,
    [id, last, settled],
  );
  const sum = (column: 'count' | 'settled') => rows.reduce((total: number, row) => total + (row[column] as number), 0);
  const hashes = (column: 'facts' | 'lines') => {
    const parts = rows.map((row) => row[column] ?? '-');
    return parts.length === 0 ? 'none' : parts.length === 1 ? String(parts[0]) : shortened(parts);
  };
  return { count: sum('count'), settled: sum('settled'), last: rows.at(-1)?.last ?? '0', facts: hashes('facts'), lines: hashes('lines') };
}
const shortened = (parts: string[]) => parts.map((part) => part.slice(0, 16)).join(' ');

const scoreText = (innings: number, score: number, wickets: number, legalBalls: number, target: number | null) =>
  `innings ${innings}: ${score}/${wickets} after ${legalBalls} legal balls${target === null ? '' : `, target ${target}`}`;

function storedScore(matches: Row[], id: string): string {
  const row = matches.find((each) => each.id === id);
  if (!row || Number(row.cycle_no) === 0) return 'no match yet';
  return scoreText(Number(row.innings), Number(row.score), Number(row.wickets), Number(row.legal_balls), row.target === null ? null : Number(row.target));
}

/** The live score has moved on, so it is counted again from the live balls up to that one. */
async function scoreFrom(live: pg.PoolClient, id: string, last: number, matches: Row[]): Promise<string> {
  const cycleNo = Number(matches.find((each) => each.id === id)?.cycle_no ?? 0);
  if (cycleNo === 0) return 'no match yet';
  const { rows } = await live.query(
    `SELECT over_no AS over, runs, wicket_kind IS NOT NULL AS wicket, legal_ball AS "legalBall" FROM balls
     WHERE match_id = $1 AND cycle_no = $2 AND seq <= $3 ORDER BY seq`, [id, cycleNo, last],
  );
  const { innings, score, wickets, legalBalls, target } = (rows as ScoringFacts[]).reduce(addBall, newScoreboard());
  return scoreText(innings, score, wickets, legalBalls, target);
}

/** Each fan's points and exact picks, from the predictions that were settled when the backup was made. */
function leaderboards(ours: Row[], theirs: Row[], id: string) {
  const settled = new Set(ours.filter((row) => row.match_id === id && row.status === 'scored').map((row) => row.id));
  return [ours, theirs].map((rows) => {
    const board = new Map<string, string>();
    const totals = new Map<string, [number, number]>();
    for (const row of rows) {
      if (!settled.has(row.id)) continue;
      const [points, exact] = totals.get(String(row.user_id)) ?? [0, 0];
      totals.set(String(row.user_id), [points + Number(row.points), exact + Number(Number(row.points) === EXACT_POINTS)]);
    }
    for (const [fan, total] of totals) board.set(fan, total.join(' '));
    return board;
  }) as [Map<string, string>, Map<string, string>];
}

const same = (a: Map<string, string>, b: Map<string, string>) => a.size === b.size && [...a].every(([key, value]) => b.get(key) === value);
