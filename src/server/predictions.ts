// Everything that reads or writes predictions. Rules: SPEC 3.8 and "The ball transaction".

import type pg from 'pg';
import {
  BUCKETS, EXACT_POINTS, openOver, pointsFor, type Bucket, type OpenOver,
} from '../shared/predictions.js';
import type {
  LeaderboardEntry, Match, MatchId, Prediction, PredictionsResponse,
} from '../shared/types.js';
import { inTransaction, toNumber, type Queryable } from './db.js';
import type { Limit } from './limit.js';

export interface Pick extends OpenOver {
  bucket: Bucket;
}

export interface Predictions {
  save(userId: string, matchId: MatchId, pick: Pick): Promise<Prediction | 'closed' | 'exists'>;
  /**
   * One fan's own, newest first: for the match starting at `matchStartSeq`, or else for the
   * current match and the one before it. Null if no match starts there.
   */
  list(userId: string, matchId: MatchId, matchStartSeq?: number): Promise<PredictionsResponse | null>;
  leaderboard(matchId: MatchId): Promise<LeaderboardEntry[]>;
  /** Call it when points have changed, so nobody joins a leaderboard read begun before that. */
  pointsChanged(matchId: MatchId): void;
}

export function openPredictions(pool: pg.Pool, limit: Limit): Predictions {
  /** Reads in progress. Requests that arrive meanwhile share the answer. */
  const reading = new Map<MatchId, Promise<LeaderboardEntry[]>>();

  return {
    save: (userId, matchId, pick) => limit(() => save(pool, userId, matchId, pick), 'save'),
    list: (userId, matchId, matchStartSeq) =>
      limit(() => list(pool, userId, matchId, matchStartSeq)),
    leaderboard(matchId) {
      const shared = reading.get(matchId);
      if (shared) return shared;
      const read = limit(() => readLeaderboard(pool, matchId)).finally(() => {
        if (reading.get(matchId) === read) reading.delete(matchId);
      });
      reading.set(matchId, read);
      return read;
    },
    pointsChanged: (matchId) => void reading.delete(matchId),
  };
}

const save = (pool: pg.Pool, userId: string, matchId: MatchId, { innings, over, bucket }: Pick) =>
  inTransaction(pool, async (client) => {
    // bowl() needs this row to itself. So either this commits before the over's first ball is
    // saved, or it sees that the over has started.
    const { rows } = await client.query(
      `SELECT status, cycle_no, innings, over_no FROM matches WHERE id = $1 FOR SHARE`,
      [matchId],
    );
    const match = rows[0];
    if (!match) throw new Error('The match row is missing');
    const open = openOver({
      status: match.status as Match['status'],
      currentInnings: match.innings,
      currentOver: match.over_no,
    });
    if (open?.innings !== innings || open.over !== over) return 'closed';

    const saved = await client.query(
      `INSERT INTO predictions (user_id, match_id, cycle_no, innings, over_no, bucket)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, match_id, cycle_no, innings, over_no) DO NOTHING
       RETURNING *, (SELECT c.first_seq FROM match_cycles c
                     WHERE c.match_id = $2 AND c.cycle_no = $3) AS first_seq`,
      [userId, matchId, match.cycle_no, innings, over, bucket],
    );
    return saved.rows[0] ? toPrediction(saved.rows[0]) : 'exists';
  });

async function list(
  db: Queryable,
  userId: string,
  matchId: MatchId,
  matchStartSeq?: number,
): Promise<PredictionsResponse | null> {
  const { rows } = await db.query(
    `SELECT m.cycle_no, coalesce(c.first_seq, m.last_seq + 1) AS current_seq,
       (SELECT w.cycle_no FROM match_cycles w
        WHERE w.match_id = m.id AND w.first_seq = $2) AS wanted
     FROM matches m
     LEFT JOIN match_cycles c ON c.match_id = m.id AND c.cycle_no = m.cycle_no
     WHERE m.id = $1`,
    [matchId, matchStartSeq ?? null],
  );
  const match = rows[0];
  if (!match) throw new Error('The match row is missing');
  if (matchStartSeq !== undefined && match.wanted === null) return null;
  const cycles =
    matchStartSeq === undefined ? [match.cycle_no, match.cycle_no - 1] : [match.wanted];
  // A fan can only predict the next over, so this order is also newest first.
  const found = await db.query(
    `SELECT p.*, c.first_seq
     FROM predictions p
     JOIN match_cycles c ON c.match_id = p.match_id AND c.cycle_no = p.cycle_no
     WHERE p.user_id = $1 AND p.match_id = $2 AND p.cycle_no = ANY ($3::integer[])
     ORDER BY p.cycle_no DESC, p.innings DESC, p.over_no DESC`,
    [userId, matchId, cycles],
  );
  return {
    currentMatchStartSeq: toNumber(match.current_seq),
    predictions: found.rows.map(toPrediction),
  };
}

/** Never selects an email. */
async function readLeaderboard(db: Queryable, matchId: MatchId): Promise<LeaderboardEntry[]> {
  const { rows } = await db.query(
    `SELECT rank() OVER (ORDER BY t.points DESC, t.exact DESC)::integer AS rank,
       t.user_id, u.name, t.points, t.exact
     FROM (SELECT user_id, sum(points)::integer AS points,
             (count(*) FILTER (WHERE points = $2))::integer AS exact
           FROM predictions WHERE match_id = $1 AND status = 'scored' GROUP BY user_id) t
     JOIN users u ON u.id = t.user_id
     ORDER BY rank, lower(u.name), u.name, u.id`,
    [matchId, EXACT_POINTS],
  );
  return rows.map((row) => ({
    rank: row.rank,
    userId: row.user_id,
    name: row.name,
    points: row.points,
    correctPredictions: row.exact,
  }));
}

function toPrediction(row: pg.QueryResultRow): Prediction {
  return {
    id: row.id,
    matchId: row.match_id,
    matchStartSeq: toNumber(row.first_seq),
    innings: row.innings,
    over: row.over_no,
    bucket: row.bucket,
    status: row.status,
    points: row.points,
    createdAt: row.created_at.toISOString(),
  };
}

export interface OverKey {
  matchId: MatchId;
  cycleNo: number;
  innings: number;
  over: number;
}

/** Every run in an over so far, extras included. Null if it has no ball. */
export async function runsInOver(db: Queryable, key: OverKey): Promise<number | null> {
  // `balls` is indexed by seq, so its range is limited to this match's. Both ends must be values
  // and not joined columns: PostgreSQL then used only one of them, and read every ball ever
  // stored. With 1.35 million, that held up the ball by 0.9 s.
  const { rows } = await db.query(
    `SELECT sum(runs)::integer AS runs FROM balls
     WHERE match_id = $1 AND innings = $3 AND over_no = $4
       AND seq >= (SELECT first_seq FROM match_cycles WHERE match_id = $1 AND cycle_no = $2)
       AND seq < coalesce(
         (SELECT first_seq FROM match_cycles WHERE match_id = $1 AND cycle_no = $2 + 1), 9223372036854775807)`,
    [key.matchId, key.cycleNo, key.innings, key.over],
  );
  return rows[0].runs;
}

/** Scores a finished over's pending predictions. Doing it again changes nothing. */
export async function scoreOver(db: Queryable, key: OverKey, runs: number): Promise<void> {
  const points = Object.fromEntries(BUCKETS.map((bucket) => [bucket, pointsFor(bucket, runs)]));
  await db.query(
    `UPDATE predictions SET status = 'scored', points = ($5::jsonb ->> bucket)::smallint
     WHERE match_id = $1 AND cycle_no = $2 AND innings = $3 AND over_no = $4 AND status = 'pending'`,
    [key.matchId, key.cycleNo, key.innings, key.over, JSON.stringify(points)],
  );
}

/** For an innings that has ended: voids pending predictions from this over onwards. */
export async function voidOversFrom(db: Queryable, key: OverKey): Promise<void> {
  await db.query(
    `UPDATE predictions SET status = 'void', points = 0
     WHERE match_id = $1 AND cycle_no = $2 AND innings = $3 AND over_no >= $4 AND status = 'pending'`,
    [key.matchId, key.cycleNo, key.innings, key.over],
  );
}

/** A place in a match centre's history: match cycle, innings, over. */
export type Position = readonly [cycleNo: number, innings: number, over: number];

/**
 * Settles pending predictions of finished and never-started overs from `from` up to, but not
 * including, `end`. No prediction can be added before `end`, so that part is then settled for
 * good. It normally finds nothing: an over is scored with its last ball, unless a server from
 * before predictions bowled it.
 */
export async function settleOvers(
  db: Queryable,
  matchId: MatchId,
  from: Position,
  end: Position,
): Promise<void> {
  // The row comparisons match the index's order, so only this part of it is read.
  const { rows } = await db.query(
    `SELECT DISTINCT cycle_no, innings, over_no FROM predictions
     WHERE match_id = $1 AND status = 'pending'
       AND (cycle_no, innings, over_no) >= ($2::integer, $3::smallint, $4::smallint)
       AND (cycle_no, innings, over_no) < ($5::integer, $6::smallint, $7::smallint)`,
    [matchId, ...from, ...end],
  );
  for (const row of rows) {
    const key = { matchId, cycleNo: row.cycle_no, innings: row.innings, over: row.over_no };
    const runs = await runsInOver(db, key);
    if (runs === null) await voidOversFrom(db, key);
    else await scoreOver(db, key, runs);
  }
}
