// The only scoring rules. The server uses them for the stored score, and the web app for the
// live one, because "ball" messages carry no score. Pure: no clock, network or database.

import { BALLS_PER_OVER, formatOvers, MAX_WICKETS, OVERS_PER_INNINGS } from './rules.js';
import type { Ball, Match } from './types.js';

export interface Scoreboard {
  innings: 1 | 2;
  /** First-innings total plus 1; null in the first innings. */
  target: number | null;
  score: number;
  wickets: number;
  legalBalls: number;
  /** The last over that has started; 0 before the first ball. */
  currentOver: number;
}

/** With a target, this is the second innings. */
export function newScoreboard(target: number | null = null): Scoreboard {
  return {
    innings: target === null ? 1 : 2,
    target,
    score: 0,
    wickets: 0,
    legalBalls: 0,
    currentOver: 0,
  };
}

export type ScoringFacts = Pick<Ball, 'over' | 'runs' | 'wicket' | 'legalBall'>;

/**
 * The scoreboard after one more ball. If that ball ends the first innings, this is already
 * the second innings with its target. After a match's last ball, it is the final score.
 */
export function addBall(board: Scoreboard, ball: ScoringFacts): Scoreboard {
  return closeInnings(countBall(board, ball));
}

/** First half of addBall. The simulator needs the totals before the innings is closed. */
export function countBall(board: Scoreboard, ball: ScoringFacts): Scoreboard {
  return {
    innings: board.innings,
    target: board.target,
    score: board.score + ball.runs,
    wickets: board.wickets + (ball.wicket ? 1 : 0),
    legalBalls: board.legalBalls + (ball.legalBall ? 1 : 0),
    currentOver: ball.over,
  };
}

/** Second half of addBall. */
export function closeInnings(board: Scoreboard): Scoreboard {
  return board.innings === 1 && isInningsOver(board) ? newScoreboard(board.score + 1) : board;
}

export function isInningsOver(board: Scoreboard): boolean {
  return (
    board.wickets >= MAX_WICKETS ||
    board.legalBalls >= OVERS_PER_INNINGS * BALLS_PER_OVER ||
    (board.target !== null && board.score >= board.target)
  );
}

/**
 * Who is at each end for the next ball: the striker, then the non-striker. `newBatter` takes the
 * place of whoever was out.
 */
export function endsAfter<Name extends string | null>(
  { striker, nonStriker, dismissal, legalBall, runs, ball }: Pick<Ball, 'striker' | 'nonStriker' | 'dismissal' | 'legalBall' | 'runs' | 'ball'>,
  newBatter: Name,
): [string | Name, string | Name] {
  const stays = (player: string) => (dismissal?.playerOut === player ? newBatter : player);
  // The one-run penalty for a wide or no-ball isn't run, so it doesn't change the strike.
  const ranOdd = legalBall && runs % 2 === 1;
  const overEnded = legalBall && ball === BALLS_PER_OVER;
  return ranOdd === overEnded ? [stays(striker), stays(nonStriker)] : [stays(nonStriker), stays(striker)];
}

/** Two decimals; 0 before a legal ball. */
export function runRate(score: number, legalBalls: number): number {
  if (legalBalls === 0) return 0;
  return Math.round((score * BALLS_PER_OVER * 100) / legalBalls) / 100;
}

export type ScoreFields = Pick<
  Match,
  | 'currentInnings' | 'currentOver' | 'score' | 'wickets' | 'legalBalls' | 'runRate' | 'target'
  | 'overs'
>;

/** A scoreboard as the fields of a Match. */
export function scoreFields(board: Scoreboard): ScoreFields {
  return {
    currentInnings: board.innings,
    currentOver: board.currentOver,
    score: board.score,
    wickets: board.wickets,
    legalBalls: board.legalBalls,
    runRate: runRate(board.score, board.legalBalls),
    target: board.target,
    overs: formatOvers(board.legalBalls),
  };
}
