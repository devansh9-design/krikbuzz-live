// Everything that reads or writes matches. bowl() is the only code that writes balls.

import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { bucketOf } from '../shared/predictions.js';
import { BALLS_PER_OVER, formatOvers, MAX_WICKETS } from '../shared/rules.js';
import { scoreFields } from '../shared/scoreboard.js';
import type { Ball, FinishedMatch, Match, MatchId, OverResult, SimulateResponse } from '../shared/types.js';
import { inTransaction, migrate, toNumber, type Queryable } from './db.js';
import {
  battingTeam,
  newCycle,
  nextDelivery,
  rebuildMatch,
  startMatch,
  type Cycle,
  type MatchDelivery,
  type MatchState,
} from './match.js';
import {
  runsInOver, scoreOver, settleOvers, voidOversFrom, type Position,
} from './predictions.js';
import { describe, type SimulatedBall } from './simulator.js';
import type { Mark } from './timing.js';
import type { SimulateRequest } from './validation.js';

/** One match centre. Both use the same code; only demo starts a new match by itself. */
export interface MatchStore {
  getMatch(): Promise<Match>;
  /** Stored balls after `since`, in order. */
  getBalls(since: number, limit: number): Promise<Ball[]>;
  getLast(): Promise<LastBall>;
  /** The last 20 matches that have a result, newest first. */
  getFinished(): Promise<FinishedMatch[]>;
  /**
   * Saves and returns the next delivery. If the last ball isn't `expectedSeq`, another server
   * has bowled since: nothing is saved, and the answer is "stale". It is "idle" if no match
   * is in progress.
   */
  bowl(expectedSeq: number, mark?: Mark): Promise<Ball | 'stale' | 'idle'>;
  /** The result of the over that this stored ball ended, or null if it didn't end one. */
  overEndedBy(ball: Ball): Promise<OverResult | null>;
  /**
   * Settles pending predictions for overs that are finished or never started. bowl() scores
   * its own overs, so this is for overs that a server from before predictions bowled.
   */
  settle(): Promise<void>;
  /** Starts a match, unless one is in progress. */
  start(request: SimulateRequest): Promise<SimulateResponse['status']>;
}

export type MatchStores = Record<MatchId, MatchStore>;

export interface LastBall {
  /** The highest seq given out; 0 before the first ball. */
  seq: number;
  /** When the last stored ball was bowled, or null if there is none. */
  emittedAt: Date | null;
}

export async function openStores(pool: pg.Pool): Promise<MatchStores> {
  return { demo: await openStore(pool, 'demo'), sandbox: await openStore(pool, 'sandbox') };
}

/** Applies any migrations, and creates the match centre and demo's first match if needed. */
export async function openStore(pool: pg.Pool, id: MatchId = 'demo'): Promise<MatchStore> {
  await migrate(pool);
  await inTransaction(pool, async (client) => {
    await client.query(
      `INSERT INTO matches (id, status) VALUES ($1, $2) ON CONFLICT (id) DO NOTHING`,
      [id, id === 'demo' ? 'live' : 'idle'],
    );
    const row = await lockMatch(client, id);
    if (id === 'demo' && row.cycleNo === 0) await startCycle(client, id, row, new Date());
  });

  // The state after the last ball this server saved. It is used only if the locked row shows
  // that nothing has happened since; otherwise the state is rebuilt from the database.
  let known: { state: MatchState; lastSeq: number; ended: OverResult | null } | null = null;

  /** Every prediction before this place is settled for good. */
  let settledTo: Position = [0, 0, 0];

  const bowlOnce = (expectedSeq: number, mark?: Mark) =>
    inTransaction(pool, async (client) => {
      const row = await lockMatch(client, id);
      mark?.('lock');
      if (row.lastSeq !== expectedSeq) return 'stale';
      if (row.status !== 'live') return 'idle';
      const state =
        known?.lastSeq === row.lastSeq && known.state.cycle.cycleNo === row.cycleNo
          ? known.state
          : await loadState(client, id, row);

      const seq = row.lastSeq + 1;
      const now = new Date();
      const delivery = nextDelivery(state, seq);
      let next = delivery.state;
      await insertBall(client, id, delivery.ball, state.cycle.cycleNo, now);
      if (delivery.result !== null) {
        await client.query(
          `UPDATE match_cycles SET result = $3, ended_at = $4 WHERE match_id = $1 AND cycle_no = $2`,
          [id, state.cycle.cycleNo, delivery.result, now],
        );
      }
      if (delivery.result !== null && id === 'demo') {
        next = await startCycle(client, id, { cycleNo: row.cycleNo, lastSeq: seq }, now);
      } else {
        await saveScore(client, id, next, seq, delivery.result === null ? 'live' : 'completed');
      }
      const ended = endsOver(delivery) ? await closeOver(client, id, state.cycle.cycleNo, delivery) : null;
      mark?.('write');

      const ball: Ball = { ...delivery.ball, result: delivery.result, emittedAt: now.toISOString() };
      return { ball, known: { state: next, lastSeq: seq, ended } };
    }, mark);

  return {
    getMatch: () => readMatch(pool, id),
    getBalls: (since, limit) => readBalls(pool, id, since, limit),
    getLast: () => readLast(pool, id),
    getFinished: () => readFinished(pool, id),
    async bowl(expectedSeq, mark) {
      const saved = await bowlOnce(expectedSeq, mark);
      if (typeof saved === 'string') return saved;
      known = saved.known;
      return saved.ball;
    },
    async overEndedBy(ball) {
      return known?.lastSeq === ball.seq ? known.ended : readOverEnd(pool, id, ball);
    },
    async settle() {
      const end = await firstUnfinishedOver(pool, id);
      await settleOvers(pool, id, settledTo, end);
      settledTo = end;
    },
    start: (request) =>
      inTransaction(pool, async (client) => {
        const row = await lockMatch(client, id);
        if (row.status === 'live') return 'already_running';
        await startCycle(client, id, row, new Date(), request);
        return 'started';
      }),
  };
}

const overResult = (innings: 1 | 2, over: number, runs: number): OverResult => ({
  type: 'over_result', innings, over, runs, bucket: bucketOf(runs),
});

const isSixthBall = (ball: Pick<Ball, 'ball' | 'legalBall'>) =>
  ball.legalBall && ball.ball === BALLS_PER_OVER;

const endsInnings = ({ ball, state, result }: MatchDelivery) =>
  result !== null || state.innings.innings !== ball.innings;

const endsOver = (delivery: MatchDelivery) => isSixthBall(delivery.ball) || endsInnings(delivery);

/** Scores the over that this delivery ended, and voids later ones if the innings ended too. */
async function closeOver(
  client: pg.PoolClient,
  matchId: MatchId,
  cycleNo: number,
  delivery: MatchDelivery,
): Promise<OverResult> {
  const { innings, over } = delivery.ball;
  const key = { matchId, cycleNo, innings, over };
  const runs = await runsInOver(client, key);
  if (runs === null) throw new Error('The over that has just ended has no balls');
  await scoreOver(client, key, runs);
  if (endsInnings(delivery)) await voidOversFrom(client, { ...key, over: over + 1 });
  return overResult(innings, over, runs);
}

/** For a ball that another server bowled, so only what is stored is known about it. */
async function readOverEnd(db: Queryable, id: MatchId, ball: Ball): Promise<OverResult | null> {
  const isCertain = isSixthBall(ball) || ball.result !== null;
  if (!isCertain && !ball.wicket) return null;
  const { rows } = await db.query(
    `SELECT (sum(o.runs) FILTER (WHERE o.over_no = b.over_no))::integer AS runs,
       count(o.wicket_kind)::integer AS wickets
     FROM balls b
     JOIN match_cycles c ON c.match_id = b.match_id AND c.cycle_no = b.cycle_no
     JOIN balls o ON o.match_id = b.match_id AND o.seq BETWEEN c.first_seq AND b.seq
       AND o.innings = b.innings
     WHERE b.match_id = $1 AND b.seq = $2`,
    [id, ball.seq],
  );
  const { runs, wickets } = rows[0];
  if (!isCertain && wickets < MAX_WICKETS) return null;
  return overResult(ball.innings, ball.over, runs);
}

/** Every over before this place is finished, or never started because its innings ended. */
async function firstUnfinishedOver(db: Queryable, id: MatchId): Promise<Position> {
  const { rows } = await db.query(
    'SELECT status, cycle_no, innings, over_no, legal_balls FROM matches WHERE id = $1',
    [id],
  );
  const row = rows[0];
  if (!row) throw new Error('The match row is missing');
  if (row.status === 'completed') return [row.cycle_no + 1, 0, 0];
  const isFinished = row.legal_balls === row.over_no * BALLS_PER_OVER;
  return [row.cycle_no, row.innings, isFinished ? row.over_no + 1 : row.over_no];
}

interface MatchRow {
  status: Match['status'];
  cycleNo: number;
  lastSeq: number;
  innings: number;
  overNo: number;
  score: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
}

/**
 * Whoever holds this lock is the only one who can bowl. NO KEY, because saving a chat message
 * makes PostgreSQL lock the match's key, and neither should wait for the other.
 */
async function lockMatch(client: pg.PoolClient, id: MatchId): Promise<MatchRow> {
  const { rows } = await client.query(
    `SELECT status, cycle_no, last_seq, innings, over_no, score, wickets, legal_balls, target
     FROM matches WHERE id = $1 FOR NO KEY UPDATE`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new Error('The match row is missing');
  return {
    status: row.status,
    cycleNo: row.cycle_no,
    lastSeq: toNumber(row.last_seq),
    innings: row.innings,
    overNo: row.over_no,
    score: row.score,
    wickets: row.wickets,
    legalBalls: row.legal_balls,
    target: row.target,
  };
}

async function loadState(client: pg.PoolClient, id: MatchId, row: MatchRow): Promise<MatchState> {
  const { rows } = await client.query(
    `SELECT seed, scenario, team1, team2, venue, toss_winner, toss_decision, first_seq
     FROM match_cycles WHERE match_id = $1 AND cycle_no = $2`,
    [id, row.cycleNo],
  );
  const stored = rows[0];
  if (!stored) throw new Error('The current match is missing');
  const cycle: Cycle = {
    cycleNo: row.cycleNo,
    seed: stored.seed,
    scenario: stored.scenario,
    team1: stored.team1,
    team2: stored.team2,
    venue: stored.venue,
    tossWinner: stored.toss_winner,
    tossDecision: stored.toss_decision,
    firstSeq: toNumber(stored.first_seq),
  };
  const count = row.lastSeq - cycle.firstSeq + 1;
  const balls = count > 0 ? await readBalls(client, id, cycle.firstSeq - 1, count) : [];
  const state = rebuildMatch(cycle, balls);
  const { innings } = state;
  if (
    balls.length !== count ||
    innings.innings !== row.innings ||
    innings.currentOver !== row.overNo ||
    innings.score !== row.score ||
    innings.wickets !== row.wickets ||
    innings.legalBalls !== row.legalBalls ||
    innings.target !== row.target
  ) {
    throw new Error('The stored score does not match the stored balls');
  }
  return state;
}

/** Creates the next match and makes it the current one. `seq` continues from the last. */
async function startCycle(
  client: pg.PoolClient,
  id: MatchId,
  { cycleNo, lastSeq }: Pick<MatchRow, 'cycleNo' | 'lastSeq'>,
  now: Date,
  { seed = randomSeed(), scenario }: SimulateRequest = { seed: undefined, scenario: 'standard' },
): Promise<MatchState> {
  const cycle = newCycle(seed, cycleNo + 1, lastSeq + 1, scenario);
  await client.query(
    `INSERT INTO match_cycles (match_id, cycle_no, seed, scenario, team1, team2, venue,
       toss_winner, toss_decision, first_seq, started_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      id, cycle.cycleNo, seed, scenario, cycle.team1, cycle.team2, cycle.venue,
      cycle.tossWinner, cycle.tossDecision, cycle.firstSeq, now,
    ],
  );
  const state = startMatch(cycle);
  await saveScore(client, id, state, lastSeq, 'live');
  return state;
}

const randomSeed = () => randomBytes(8).readBigInt64BE().toString();

async function saveScore(
  client: pg.PoolClient,
  id: MatchId,
  { cycle, innings }: MatchState,
  lastSeq: number,
  status: Match['status'],
) {
  await client.query(
    `UPDATE matches SET cycle_no = $2, last_seq = $3, innings = $4, over_no = $5, score = $6,
       wickets = $7, legal_balls = $8, target = $9, status = $10
     WHERE id = $1`,
    [
      id, cycle.cycleNo, lastSeq, innings.innings, innings.currentOver, innings.score,
      innings.wickets, innings.legalBalls, innings.target, status,
    ],
  );
}

async function insertBall(
  client: pg.PoolClient,
  id: MatchId,
  ball: SimulatedBall,
  cycleNo: number,
  now: Date,
) {
  await client.query(
    `INSERT INTO balls (match_id, seq, cycle_no, innings, over_no, ball_no, striker, non_striker,
       bowler, batter_runs, extras, runs, extras_type, legal_ball, free_hit, wicket_kind,
       player_out, fielder, emitted_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
    [
      id, ball.seq, cycleNo, ball.innings, ball.over, ball.ball, ball.striker,
      ball.nonStriker, ball.bowler, ball.batterRuns, ball.extras, ball.runs, ball.extrasType,
      ball.legalBall, ball.freeHit, ball.dismissal?.kind ?? null,
      ball.dismissal?.playerOut ?? null, ball.dismissal?.fielder ?? null, now,
    ],
  );
}

async function readLast(db: Queryable, id: MatchId): Promise<LastBall> {
  const { rows } = await db.query(
    `SELECT m.last_seq, (SELECT b.emitted_at FROM balls b WHERE b.match_id = m.id
                         ORDER BY b.seq DESC LIMIT 1) AS emitted_at
     FROM matches m WHERE m.id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new Error('The match is missing');
  return { seq: toNumber(row.last_seq), emittedAt: row.emitted_at };
}

const FINISHED_SHOWN = 20;

// The reads below feed the API and the WebSocket, so none may select the seed.

/** Both keys are used from their end, so the time doesn't grow with the number of matches played. */
async function readFinished(db: Queryable, id: MatchId): Promise<FinishedMatch[]> {
  const { rows } = await db.query(
    `SELECT c.first_seq, c.team1, c.team2, c.toss_winner, c.toss_decision, c.venue, c.result, c.ended_at, b.*
     FROM (SELECT match_id, cycle_no, first_seq, team1, team2, toss_winner, toss_decision, venue, result, ended_at
           FROM match_cycles WHERE match_id = $1 AND result IS NOT NULL
           ORDER BY cycle_no DESC LIMIT $2) c
     LEFT JOIN match_cycles following
       ON following.match_id = c.match_id AND following.cycle_no = c.cycle_no + 1
     CROSS JOIN LATERAL (
       SELECT max(seq) AS last_seq,
         coalesce(sum(runs) FILTER (WHERE innings = 1), 0)::integer AS score1,
         coalesce(sum(runs) FILTER (WHERE innings = 2), 0)::integer AS score2,
         (count(wicket_kind) FILTER (WHERE innings = 1))::integer AS wickets1,
         (count(wicket_kind) FILTER (WHERE innings = 2))::integer AS wickets2,
         (count(*) FILTER (WHERE innings = 1 AND legal_ball))::integer AS legal1,
         (count(*) FILTER (WHERE innings = 2 AND legal_ball))::integer AS legal2
       FROM balls
       WHERE match_id = c.match_id AND seq >= c.first_seq
         AND seq < coalesce(following.first_seq, 9223372036854775807)
     ) b
     ORDER BY c.cycle_no DESC`,
    [id, FINISHED_SHOWN],
  );
  return rows.map((row) => ({
    matchStartSeq: toNumber(row.first_seq),
    lastSeq: toNumber(row.last_seq),
    team1: row.team1,
    team2: row.team2,
    innings: [
      { team: battingTeam(tossOf(row), 1), score: row.score1, wickets: row.wickets1, overs: formatOvers(row.legal1) },
      { team: battingTeam(tossOf(row), 2), score: row.score2, wickets: row.wickets2, overs: formatOvers(row.legal2) },
    ],
    result: row.result,
    venue: row.venue,
    endedAt: row.ended_at.toISOString(),
  }));
}

async function readMatch(db: Queryable, id: MatchId): Promise<Match> {
  const { rows } = await db.query(
    `SELECT m.id, m.status, m.innings, m.over_no, m.score, m.wickets, m.legal_balls, m.target,
       m.last_seq, c.team1, c.team2, c.venue, c.toss_winner, c.toss_decision, c.first_seq,
       coalesce(c.result, previous.result) AS last_result
     FROM matches m
     LEFT JOIN match_cycles c ON c.match_id = m.id AND c.cycle_no = m.cycle_no
     LEFT JOIN match_cycles previous
       ON previous.match_id = m.id AND previous.cycle_no = m.cycle_no - 1
     WHERE m.id = $1`,
    [id],
  );
  const row = rows[0];
  if (!row) throw new Error('The match is missing');
  return {
    id: row.id,
    team1: row.team1,
    team2: row.team2,
    status: row.status,
    venue: row.venue,
    ...scoreFields({
      innings: row.innings,
      currentOver: row.over_no,
      score: row.score,
      wickets: row.wickets,
      legalBalls: row.legal_balls,
      target: row.target,
    }),
    battingTeam: row.team1 && battingTeam(tossOf(row), row.innings),
    mode: 'simulation',
    lastSeq: toNumber(row.last_seq),
    matchStartSeq: row.first_seq === null ? toNumber(row.last_seq) + 1 : toNumber(row.first_seq),
    lastResult: row.last_result,
  };
}

async function readBalls(
  db: Queryable,
  id: MatchId,
  since: number,
  limit: number,
): Promise<Ball[]> {
  // A match's last ball is the one just before the next match's first. If there is no next
  // match, as in sandbox, it is the last ball of all.
  const { rows } = await db.query(
    `SELECT b.seq, b.innings, b.over_no, b.ball_no, b.runs, b.batter_runs, b.extras,
       b.extras_type, b.legal_ball, b.free_hit, b.wicket_kind, b.player_out, b.fielder,
       b.striker, b.non_striker, b.bowler, b.commentary, b.commentary_source, b.emitted_at,
       c.team1, c.team2, c.toss_winner, c.toss_decision,
       CASE WHEN b.seq + 1 = coalesce(following.first_seq, m.last_seq + 1) THEN c.result END AS result
     FROM balls b
     JOIN matches m ON m.id = b.match_id
     JOIN match_cycles c ON c.match_id = b.match_id AND c.cycle_no = b.cycle_no
     LEFT JOIN match_cycles following
       ON following.match_id = b.match_id AND following.cycle_no = b.cycle_no + 1
     WHERE b.match_id = $1 AND b.seq > $2
     ORDER BY b.seq
     LIMIT $3`,
    [id, since, limit],
  );
  return rows.map(toBall);
}

function toBall(row: pg.QueryResultRow): Ball {
  const facts = {
    striker: row.striker as string,
    bowler: row.bowler as string,
    batterRuns: row.batter_runs as number,
    extras: row.extras as number,
    extrasType: row.extras_type as Ball['extrasType'],
    freeHit: row.free_hit as boolean,
    dismissal: row.wicket_kind
      ? { kind: row.wicket_kind, playerOut: row.player_out, fielder: row.fielder }
      : null,
  };
  return {
    type: 'ball',
    seq: toNumber(row.seq),
    innings: row.innings,
    over: row.over_no,
    ball: row.ball_no,
    runs: row.runs,
    batterRuns: facts.batterRuns,
    extras: facts.extras,
    extrasType: facts.extrasType,
    legalBall: row.legal_ball,
    freeHit: facts.freeHit,
    wicket: facts.dismissal !== null,
    dismissal: facts.dismissal,
    battingTeam: battingTeam(tossOf(row), row.innings),
    striker: facts.striker,
    nonStriker: row.non_striker,
    bowler: facts.bowler,
    description: describe(facts),
    commentary: row.commentary,
    commentarySource: row.commentary_source,
    result: row.result,
    emittedAt: row.emitted_at.toISOString(),
  };
}

const tossOf = (row: pg.QueryResultRow) => ({
  team1: row.team1 as string,
  team2: row.team2 as string,
  tossWinner: row.toss_winner as string,
  tossDecision: row.toss_decision as 'bat' | 'bowl',
});
