// The commentary queue and its request counts, in the database (SPEC 3.11). The queue is every
// ball without an AI line and with fewer than 5 rejections. Each method is one short query, and
// none of them locks the match row, so a ball never waits for them.

import type pg from 'pg';
import type { MatchId } from '../shared/types.js';
import { factsOf } from './commentary.js';
import type { BallFacts } from './commentary-check.js';
import { toNumber } from './db.js';
import type { Limit } from './limit.js';

export const MAX_REJECTIONS = 5;
/** A match's last balls stay current for this long, or the winning hit would wait for the next idle run. */
const JUST_BOWLED = `interval '2 minutes'`;

export type UsagePart = 'retry' | 'scheduled' | 'watched';

export interface BallKey {
  matchId: MatchId;
  seq: number;
}

export interface WaitingBall extends BallKey {
  cycleNo: number;
  facts: BallFacts;
}

export interface Line extends BallKey {
  line: string;
}

export interface CommentaryStore {
  /**
   * Reserves up to `limit` waiting balls, newest first, so that no other server takes them. With
   * `watched`, only the current matches of these match centres.
   */
  reserve(limit: number, forMs: number, watched?: readonly MatchId[]): Promise<BallKey[]>;
  /** The facts of these balls, and the AI lines their matches already have. */
  read(keys: readonly BallKey[]): Promise<{ balls: WaitingBall[]; lines: { matchId: MatchId; cycleNo: number; line: string }[] }>;
  /** Saves each line whose ball has no AI line yet, and returns those. */
  saveAi(lines: readonly Line[]): Promise<Line[]>;
  /** Counts one rejection for each ball and gives it back. Returns the new counts. */
  reject(keys: readonly BallKey[]): Promise<(BallKey & { rejections: number; hasLine: boolean })[]>;
  /** Gives balls back without counting anything. */
  release(keys: readonly BallKey[]): Promise<void>;
  /** Balls of the current match, bowled by then, that have no line at all. */
  withoutLine(matchId: MatchId, bowledBy: Date, limit: number): Promise<BallKey[]>;
  /** Saves each line whose ball has none, and returns those. */
  saveFallback(lines: readonly Line[]): Promise<Line[]>;
  /** Whether a ball that has never been tried has waited since before then. */
  hasWaitedSince(time: Date): Promise<boolean>;
  /** Counts one request, unless that part of the day already has `most`. False means don't send. */
  countRequest(day: string, part: UsagePart, most: number): Promise<boolean>;
}

const WAITING = `b.commentary_source IS DISTINCT FROM 'ai' AND b.commentary_attempts < ${MAX_REJECTIONS}`;
const KEYS = `unnest($1::text[], $2::bigint[]) AS k (match_id, seq)`;
const keyArrays = (keys: readonly BallKey[]) => [keys.map((key) => key.matchId), keys.map((key) => key.seq)];
const toKey = (row: pg.QueryResultRow): BallKey => ({ matchId: row.match_id, seq: toNumber(row.seq) });
const toLine = (row: pg.QueryResultRow): Line => ({ ...toKey(row), line: row.commentary });

/**
 * `onChanged` is told about every line that was saved, before anyone else is. `isCertain` is false
 * if saving failed, because the database may have saved it anyway.
 */
export function openCommentaryStore(
  pool: pg.Pool, limit: Limit, onChanged?: (keys: readonly BallKey[], isCertain: boolean) => void,
): CommentaryStore {
  const query = async (text: string, values: unknown[]) => (await limit(() => pool.query(text, values))).rows;

  const saveLines = async (lines: readonly Line[], source: 'ai' | 'fallback', onlyIf: string) => {
    if (lines.length === 0) return [];
    const rows = await query(
      `UPDATE balls b SET commentary = k.line, commentary_source = '${source}'
         ${source === 'ai' ? ', commentary_retry_at = NULL' : ''}
       FROM unnest($1::text[], $2::bigint[], $3::text[]) AS k (match_id, seq, line)
       WHERE b.match_id = k.match_id AND b.seq = k.seq AND ${onlyIf}
       RETURNING b.match_id, b.seq, b.commentary`,
      [...keyArrays(lines), lines.map(({ line }) => line)],
    ).catch((error: unknown) => {
      onChanged?.(lines, false);
      throw error;
    });
    const saved = rows.map(toLine);
    onChanged?.(saved, true);
    return saved;
  };

  return {
    async reserve(most, forMs, watched) {
      // Locks go in the inner query, so two servers never wait for each other's balls.
      const rows = await query(
        `UPDATE balls b SET commentary_retry_at = now() + $2 * interval '1 ms'
         FROM (
           SELECT w.match_id, w.seq FROM matches m
           CROSS JOIN LATERAL (
             SELECT b.match_id, b.seq, b.emitted_at FROM balls b
             WHERE b.match_id = m.id AND ${WAITING}
               AND (b.commentary_retry_at IS NULL OR b.commentary_retry_at <= now())
               AND ($3::text[] IS NULL OR b.cycle_no = m.cycle_no OR b.emitted_at > now() - ${JUST_BOWLED})
             ORDER BY b.seq DESC LIMIT $1
             FOR UPDATE SKIP LOCKED
           ) w
           WHERE $3::text[] IS NULL OR m.id = ANY ($3)
           ORDER BY w.emitted_at DESC LIMIT $1
         ) chosen
         WHERE b.match_id = chosen.match_id AND b.seq = chosen.seq
         RETURNING b.match_id, b.seq`,
        [most, forMs, watched ?? null],
      );
      return rows.map(toKey);
    },

    async read(keys) {
      if (keys.length === 0) return { balls: [], lines: [] };
      const rows = await query(
        `WITH wanted AS (
           SELECT DISTINCT b.match_id, b.cycle_no FROM ${KEYS} JOIN balls b USING (match_id, seq)
         )
         SELECT b.match_id, b.cycle_no, b.seq, b.innings, b.over_no, b.ball_no, b.legal_ball, b.striker,
           b.non_striker, b.bowler, b.batter_runs, b.extras, b.extras_type, b.free_hit, b.wicket_kind,
           b.player_out, b.fielder, b.commentary, b.commentary_source,
           (sum(b.runs) OVER so_far)::integer AS score,
           (count(b.wicket_kind) OVER so_far)::integer AS wickets,
           (sum(b.runs) FILTER (WHERE b.innings = 1) OVER (PARTITION BY b.match_id, b.cycle_no))::integer AS first_total,
           CASE WHEN b.seq = ends.seq THEN c.result END AS result
         FROM wanted
         JOIN match_cycles c USING (match_id, cycle_no)
         JOIN matches m ON m.id = c.match_id
         LEFT JOIN match_cycles following ON following.match_id = c.match_id AND following.cycle_no = c.cycle_no + 1
         CROSS JOIN LATERAL (SELECT coalesce(following.first_seq - 1, m.last_seq) AS seq) ends
         JOIN balls b ON b.match_id = c.match_id AND b.seq BETWEEN c.first_seq AND ends.seq
         WINDOW so_far AS (PARTITION BY b.match_id, b.cycle_no, b.innings ORDER BY b.seq)
         ORDER BY b.match_id, b.seq`,
        keyArrays(keys),
      );
      const wanted = new Set(keys.map(({ matchId, seq }) => `${matchId} ${seq}`));
      return {
        balls: rows.filter((row) => wanted.has(`${row.match_id} ${row.seq}`)).map((row) => ({
          ...toKey(row),
          cycleNo: row.cycle_no,
          facts: factsOf(
            {
              over: row.over_no, ball: row.ball_no, legalBall: row.legal_ball, striker: row.striker, nonStriker: row.non_striker,
              bowler: row.bowler, batterRuns: row.batter_runs, extras: row.extras, extrasType: row.extras_type, freeHit: row.free_hit,
              dismissal: row.wicket_kind ? { kind: row.wicket_kind, playerOut: row.player_out, fielder: row.fielder } : null,
              result: row.result,
            },
            { score: row.score, wickets: row.wickets, target: row.innings === 2 ? row.first_total + 1 : null },
          ),
        })),
        lines: rows.filter((row) => row.commentary_source === 'ai')
          .map((row) => ({ matchId: row.match_id, cycleNo: row.cycle_no, line: row.commentary })),
      };
    },

    saveAi: (lines) => saveLines(lines, 'ai', `b.commentary_source IS DISTINCT FROM 'ai'`),
    saveFallback: (lines) => saveLines(lines, 'fallback', 'b.commentary IS NULL'),

    async reject(keys) {
      if (keys.length === 0) return [];
      const rows = await query(
        `UPDATE balls b SET commentary_attempts = b.commentary_attempts + 1, commentary_retry_at = NULL
         FROM ${KEYS} WHERE b.match_id = k.match_id AND b.seq = k.seq AND ${WAITING}
         RETURNING b.match_id, b.seq, b.commentary_attempts, b.commentary IS NOT NULL AS has_line`,
        keyArrays(keys),
      );
      return rows.map((row) => ({ ...toKey(row), rejections: row.commentary_attempts, hasLine: row.has_line }));
    },

    async release(keys) {
      if (keys.length === 0) return;
      await query(
        `UPDATE balls b SET commentary_retry_at = NULL
         FROM ${KEYS} WHERE b.match_id = k.match_id AND b.seq = k.seq AND b.commentary_source IS DISTINCT FROM 'ai'`,
        keyArrays(keys),
      );
    },

    async withoutLine(matchId, bowledBy, most) {
      const rows = await query(
        `SELECT b.match_id, b.seq FROM balls b JOIN matches m ON m.id = b.match_id
         WHERE b.match_id = $1 AND ${WAITING} AND b.commentary IS NULL AND b.emitted_at <= $2
           AND (b.cycle_no = m.cycle_no OR b.emitted_at > now() - ${JUST_BOWLED})
         ORDER BY b.seq DESC LIMIT $3`,
        [matchId, bowledBy, most],
      );
      return rows.map(toKey);
    },

    async hasWaitedSince(time) {
      const rows = await query(
        `SELECT EXISTS (SELECT FROM balls b WHERE ${WAITING} AND b.commentary_attempts = 0 AND b.emitted_at <= $1) AS found`,
        [time],
      );
      return rows[0]!.found;
    },

    async countRequest(day, part, most) {
      if (most < 1) return false;
      const rows = await query(
        `INSERT INTO ai_usage AS u (day, feature, part, requests) VALUES ($1, 'commentary', $2, 1)
         ON CONFLICT (day, feature, part) DO UPDATE SET requests = u.requests + 1 WHERE u.requests < $3
         RETURNING u.requests`,
        [day, part, most],
      );
      return rows.length > 0;
    },
  };
}
