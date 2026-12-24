// Everything that reads or writes matches. bowl() is the only code that writes balls.

import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { scoreFields } from '../shared/scoreboard.js';
import type { Ball, Match } from '../shared/types.js';
import { inTransaction, migrate } from './db.js';
import {
  battingTeam,
  newCycle,
  nextDelivery,
  rebuildMatch,
  startMatch,
  type Cycle,
  type MatchState,
} from './match.js';
import { describe, type SimulatedBall } from './simulator.js';
import type { Mark } from './timing.js';

const MATCH_ID = 'demo';

type Queryable = pg.Pool | pg.PoolClient;

export interface MatchStore {
  getMatch(): Promise<Match>;
  hasMatch(id: string): boolean;
  /** Stored balls after `since`, in order. */
  getBalls(since: number, limit: number): Promise<Ball[]>;
  getLast(): Promise<LastBall>;
  /**
   * Saves and returns the next delivery. If the last ball isn't `expectedSeq`, another server
   * has bowled since: nothing is saved, and the answer is "stale".
   */
  bowl(expectedSeq: number, mark?: Mark): Promise<Ball | 'stale'>;
}

export interface LastBall {
  /** The highest seq given out; 0 before the first ball. */
  seq: number;
  /** When the last stored ball was bowled, or null if there is none. */
  emittedAt: Date | null;
}

/** Applies any migrations, and creates the first match if they don't exist yet. */
export async function openStore(pool: pg.Pool): Promise<MatchStore> {
  await migrate(pool);
  await inTransaction(pool, async (client) => {
    await client.query(
      `INSERT INTO matches (id, status) VALUES ($1, 'live') ON CONFLICT (id) DO NOTHING`,
      [MATCH_ID],
    );
    const { cycleNo, lastSeq } = await lockMatch(client);
    if (cycleNo === 0) {
      const state = await createCycle(client, 1, lastSeq + 1, new Date());
      await saveScore(client, state, lastSeq);
    }
  });

  // The state after the last ball this server saved. It is used only if the locked row shows
  // that nothing has happened since; otherwise the state is rebuilt from the database.
  let known: { state: MatchState; lastSeq: number } | null = null;

  const bowlOnce = (expectedSeq: number, mark?: Mark) =>
    inTransaction(pool, async (client) => {
      const row = await lockMatch(client);
      mark?.('lock');
      if (row.lastSeq !== expectedSeq) return null;
      const state =
        known?.lastSeq === row.lastSeq && known.state.cycle.cycleNo === row.cycleNo
          ? known.state
          : await loadState(client, row);

      const seq = row.lastSeq + 1;
      const now = new Date();
      const delivery = nextDelivery(state, seq);
      let next = delivery.state;
      await insertBall(client, delivery.ball, state.cycle.cycleNo, now);
      if (delivery.result !== null) {
        await client.query(
          `UPDATE match_cycles SET result = $3, ended_at = $4 WHERE match_id = $1 AND cycle_no = $2`,
          [MATCH_ID, state.cycle.cycleNo, delivery.result, now],
        );
        next = await createCycle(client, state.cycle.cycleNo + 1, seq + 1, now);
      }
      await saveScore(client, next, seq);
      mark?.('write');

      const ball: Ball = { ...delivery.ball, result: delivery.result, emittedAt: now.toISOString() };
      return { ball, known: { state: next, lastSeq: seq } };
    }, mark);

  return {
    getMatch: () => readMatch(pool),
    hasMatch: (id) => id === MATCH_ID,
    getBalls: (since, limit) => readBalls(pool, since, limit),
    getLast: () => readLast(pool),
    async bowl(expectedSeq, mark) {
      const saved = await bowlOnce(expectedSeq, mark);
      if (!saved) return 'stale';
      known = saved.known;
      return saved.ball;
    },
  };
}

interface MatchRow {
  cycleNo: number;
  lastSeq: number;
  innings: number;
  overNo: number;
  score: number;
  wickets: number;
  legalBalls: number;
  target: number | null;
}

/** Whoever holds this lock is the only one who can bowl. */
async function lockMatch(client: pg.PoolClient): Promise<MatchRow> {
  const { rows } = await client.query(
    `SELECT cycle_no, last_seq, innings, over_no, score, wickets, legal_balls, target
     FROM matches WHERE id = $1 FOR UPDATE`,
    [MATCH_ID],
  );
  const row = rows[0];
  if (!row) throw new Error('The match row is missing');
  return {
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

async function loadState(client: pg.PoolClient, row: MatchRow): Promise<MatchState> {
  const { rows } = await client.query(
    `SELECT seed, team1, team2, venue, toss_winner, toss_decision, first_seq
     FROM match_cycles WHERE match_id = $1 AND cycle_no = $2`,
    [MATCH_ID, row.cycleNo],
  );
  const stored = rows[0];
  if (!stored) throw new Error('The current match is missing');
  const cycle: Cycle = {
    cycleNo: row.cycleNo,
    seed: stored.seed,
    team1: stored.team1,
    team2: stored.team2,
    venue: stored.venue,
    tossWinner: stored.toss_winner,
    tossDecision: stored.toss_decision,
    firstSeq: toNumber(stored.first_seq),
  };
  const count = row.lastSeq - cycle.firstSeq + 1;
  const balls = count > 0 ? await readBalls(client, cycle.firstSeq - 1, count) : [];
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

async function createCycle(
  client: pg.PoolClient,
  cycleNo: number,
  firstSeq: number,
  now: Date,
): Promise<MatchState> {
  const seed = randomBytes(8).readBigInt64BE().toString();
  const cycle = newCycle(seed, cycleNo, firstSeq);
  await client.query(
    `INSERT INTO match_cycles (match_id, cycle_no, seed, scenario, team1, team2, venue,
       toss_winner, toss_decision, first_seq, started_at)
     VALUES ($1, $2, $3, 'standard', $4, $5, $6, $7, $8, $9, $10)`,
    [
      MATCH_ID, cycleNo, seed, cycle.team1, cycle.team2, cycle.venue,
      cycle.tossWinner, cycle.tossDecision, firstSeq, now,
    ],
  );
  return startMatch(cycle);
}

async function saveScore(client: pg.PoolClient, { cycle, innings }: MatchState, lastSeq: number) {
  await client.query(
    `UPDATE matches SET cycle_no = $2, last_seq = $3, innings = $4, over_no = $5, score = $6,
       wickets = $7, legal_balls = $8, target = $9
     WHERE id = $1`,
    [
      MATCH_ID, cycle.cycleNo, lastSeq, innings.innings, innings.currentOver, innings.score,
      innings.wickets, innings.legalBalls, innings.target,
    ],
  );
}

async function insertBall(client: pg.PoolClient, ball: SimulatedBall, cycleNo: number, now: Date) {
  await client.query(
    `INSERT INTO balls (match_id, seq, cycle_no, innings, over_no, ball_no, striker, non_striker,
       bowler, batter_runs, extras, runs, extras_type, legal_ball, free_hit, wicket_kind,
       player_out, fielder, emitted_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`,
    [
      MATCH_ID, ball.seq, cycleNo, ball.innings, ball.over, ball.ball, ball.striker,
      ball.nonStriker, ball.bowler, ball.batterRuns, ball.extras, ball.runs, ball.extrasType,
      ball.legalBall, ball.freeHit, ball.dismissal?.kind ?? null,
      ball.dismissal?.playerOut ?? null, ball.dismissal?.fielder ?? null, now,
    ],
  );
}

async function readLast(db: Queryable): Promise<LastBall> {
  const { rows } = await db.query(
    `SELECT m.last_seq, (SELECT b.emitted_at FROM balls b WHERE b.match_id = m.id
                         ORDER BY b.seq DESC LIMIT 1) AS emitted_at
     FROM matches m WHERE m.id = $1`,
    [MATCH_ID],
  );
  const row = rows[0];
  if (!row) throw new Error('The match is missing');
  return { seq: toNumber(row.last_seq), emittedAt: row.emitted_at };
}

// The two reads below feed the API and the WebSocket, so neither may select the seed.

async function readMatch(db: Queryable): Promise<Match> {
  const { rows } = await db.query(
    `SELECT m.id, m.status, m.innings, m.over_no, m.score, m.wickets, m.legal_balls, m.target,
       m.last_seq, c.team1, c.team2, c.venue, c.toss_winner, c.toss_decision, c.first_seq,
       previous.result AS last_result
     FROM matches m
     JOIN match_cycles c ON c.match_id = m.id AND c.cycle_no = m.cycle_no
     LEFT JOIN match_cycles previous
       ON previous.match_id = m.id AND previous.cycle_no = m.cycle_no - 1
     WHERE m.id = $1`,
    [MATCH_ID],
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
    battingTeam: battingTeam(tossOf(row), row.innings),
    mode: 'simulation',
    lastSeq: toNumber(row.last_seq),
    matchStartSeq: toNumber(row.first_seq),
    lastResult: row.last_result,
  };
}

async function readBalls(db: Queryable, since: number, limit: number): Promise<Ball[]> {
  // A match's last ball is the one just before the next match's first.
  const { rows } = await db.query(
    `SELECT b.seq, b.innings, b.over_no, b.ball_no, b.runs, b.batter_runs, b.extras,
       b.extras_type, b.legal_ball, b.free_hit, b.wicket_kind, b.player_out, b.fielder,
       b.striker, b.non_striker, b.bowler, b.commentary, b.commentary_source, b.emitted_at,
       c.team1, c.team2, c.toss_winner, c.toss_decision,
       CASE WHEN following.first_seq = b.seq + 1 THEN c.result END AS result
     FROM balls b
     JOIN match_cycles c ON c.match_id = b.match_id AND c.cycle_no = b.cycle_no
     LEFT JOIN match_cycles following
       ON following.match_id = b.match_id AND following.cycle_no = b.cycle_no + 1
     WHERE b.match_id = $1 AND b.seq > $2
     ORDER BY b.seq
     LIMIT $3`,
    [MATCH_ID, since, limit],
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

/** node-postgres returns bigint columns as text. */
const toNumber = (value: string): number => Number(value);
