// The full scorecard of a match, worked out from its balls (SPEC 3.7). Pure: no clock, network
// or database. The totals come from the same rules as the live score.

import { BALLS_PER_OVER, formatOvers } from './rules.js';
import { countBall, newScoreboard, runRate, type Scoreboard } from './scoreboard.js';
import type { Ball } from './types.js';

export type CardBall = Pick<
  Ball,
  | 'innings' | 'over' | 'runs' | 'batterRuns' | 'extras' | 'extrasType' | 'legalBall' | 'wicket' | 'dismissal'
  | 'battingTeam' | 'striker' | 'nonStriker' | 'bowler'
>;

export interface BatterLine {
  player: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  /** Runs for each 100 balls, with two decimals. Null before a ball is faced. */
  strikeRate: number | null;
  /** Such as "c Silas Cragwell b Bram Lindenroy". Null while not out. */
  howOut: string | null;
}

export interface BowlerLine {
  player: string;
  overs: string;
  /** Completed overs without a run against the bowler. Byes and leg-byes don't count against them. */
  maidens: number;
  /** Without byes and leg-byes. */
  runs: number;
  /** Without run-outs. */
  wickets: number;
  /** Runs for each over, with two decimals. Null before a legal ball. */
  economy: number | null;
}

export interface Extras {
  total: number;
  wides: number;
  noBalls: number;
  byes: number;
  legByes: number;
}

export interface FallenWicket {
  wicket: number;
  /** The team's score when it fell. */
  score: number;
  player: string;
  overs: string;
}

export interface InningsCard {
  innings: 1 | 2;
  battingTeam: string;
  /** Everyone who has been in for a ball, in batting order. */
  batting: BatterLine[];
  extras: Extras;
  total: { runs: number; wickets: number; overs: string; runRate: number };
  fallOfWickets: FallenWicket[];
  /** In the order in which they first bowled. */
  bowling: BowlerLine[];
}

const EXTRAS = { wide: 'wides', no_ball: 'noBalls', bye: 'byes', leg_bye: 'legByes' } as const;

/** One card for each innings that has had a ball. `balls` are those of one match, in order. */
export function scorecardOf(balls: readonly CardBall[]): InningsCard[] {
  return ([1, 2] as const)
    .map((innings) => balls.filter((ball) => ball.innings === innings))
    .filter((own) => own.length > 0)
    .map(cardOf);
}

function cardOf(balls: readonly CardBall[]): InningsCard {
  const { innings, battingTeam } = balls[0]!;
  const batting = new Map<string, Omit<BatterLine, 'strikeRate'>>();
  const bowling = new Map<string, { runs: number; wickets: number; legalBalls: number; maidens: number }>();
  const extras: Extras = { total: 0, wides: 0, noBalls: 0, byes: 0, legByes: 0 };
  const fallOfWickets: FallenWicket[] = [];
  let board: Scoreboard = newScoreboard();
  /** Against the bowler, in the current over. */
  let overRuns = 0;

  for (const ball of balls) {
    const { striker, nonStriker, bowler, batterRuns, extrasType, dismissal } = ball;
    board = countBall(board, ball);

    for (const player of [striker, nonStriker]) {
      if (!batting.has(player)) batting.set(player, { player, runs: 0, balls: 0, fours: 0, sixes: 0, howOut: null });
    }
    const facing = batting.get(striker)!;
    facing.runs += batterRuns;
    // A no-ball is faced, but a wide isn't.
    if (extrasType !== 'wide') facing.balls++;
    if (batterRuns === 4) facing.fours++;
    if (batterRuns === 6) facing.sixes++;

    if (!bowling.has(bowler)) bowling.set(bowler, { runs: 0, wickets: 0, legalBalls: 0, maidens: 0 });
    const figures = bowling.get(bowler)!;
    const conceded = extrasType === 'bye' || extrasType === 'leg_bye' ? 0 : ball.runs;
    figures.runs += conceded;
    overRuns += conceded;
    if (ball.legalBall) {
      figures.legalBalls++;
      if (board.legalBalls % BALLS_PER_OVER === 0) {
        if (overRuns === 0) figures.maidens++;
        overRuns = 0;
      }
    }

    if (extrasType) {
      extras.total += ball.extras;
      extras[EXTRAS[extrasType]] += ball.extras;
    }

    if (dismissal) {
      if (dismissal.kind !== 'run_out') figures.wickets++;
      batting.get(dismissal.playerOut)!.howOut = howOut(ball);
      fallOfWickets.push({
        wicket: board.wickets, score: board.score, player: dismissal.playerOut, overs: formatOvers(board.legalBalls),
      });
    }
  }

  return {
    innings,
    battingTeam,
    batting: [...batting.values()].map((line) => ({
      ...line,
      strikeRate: line.balls === 0 ? null : Math.round((line.runs * 10_000) / line.balls) / 100,
    })),
    extras,
    total: {
      runs: board.score,
      wickets: board.wickets,
      overs: formatOvers(board.legalBalls),
      runRate: runRate(board.score, board.legalBalls),
    },
    fallOfWickets,
    bowling: [...bowling].map(([player, { runs, wickets, legalBalls, maidens }]) => ({
      player,
      overs: formatOvers(legalBalls),
      maidens,
      runs,
      wickets,
      economy: legalBalls === 0 ? null : Math.round((runs * BALLS_PER_OVER * 100) / legalBalls) / 100,
    })),
  };
}

function howOut({ bowler, dismissal }: CardBall): string {
  const { kind, fielder } = dismissal!;
  switch (kind) {
    case 'bowled': return `b ${bowler}`;
    case 'lbw': return `lbw b ${bowler}`;
    case 'caught': return fielder === bowler ? `c and b ${bowler}` : `c ${fielder} b ${bowler}`;
    case 'stumped': return `st ${fielder} b ${bowler}`;
    case 'run_out': return `run out (${fielder})`;
  }
}
