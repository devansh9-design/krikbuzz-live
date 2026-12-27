// One player's figures for a match, for the player panel. Pure, like the scorecard, which gives it
// the figures that both show.

import { scorecardOf, type BatterLine, type BowlerLine, type CardBall } from '../shared/scorecard.js';

export interface OverRuns {
  over: number;
  runs: number;
}

export interface BattingFigures extends BatterLine {
  innings: 1 | 2;
  /** Balls faced without a run off the bat. Byes and leg-byes aren't off the bat, and a wide isn't faced. */
  dots: number;
  /** Runs off the bat, for each over with a ball faced. */
  byOver: OverRuns[];
}

export interface BowlingFigures extends BowlerLine {
  innings: 1 | 2;
  /** Legal balls without a run against the bowler. Byes and leg-byes don't count against them. */
  dots: number;
  wides: number;
  noBalls: number;
  /** Runs against the bowler, for each over with a ball bowled. */
  byOver: OverRuns[];
}

export interface PlayerFigures {
  /** Null for a player who hasn't been in. */
  batting: BattingFigures | null;
  /** Null for a player who hasn't bowled. */
  bowling: BowlingFigures | null;
}

/** `balls` are those of one match, in order. */
export function playerFigures(balls: readonly CardBall[], player: string): PlayerFigures {
  const figures: PlayerFigures = { batting: null, bowling: null };
  for (const card of scorecardOf(balls)) {
    const { innings } = card;
    const own = balls.filter((ball) => ball.innings === innings);

    const batter = card.batting.find((line) => line.player === player);
    if (batter) {
      const faced = own.filter((ball) => ball.striker === player && ball.extrasType !== 'wide');
      figures.batting = {
        ...batter,
        innings,
        dots: faced.filter((ball) => ball.batterRuns === 0).length,
        byOver: runsByOver(faced, (ball) => ball.batterRuns),
      };
    }

    const bowler = card.bowling.find((line) => line.player === player);
    if (bowler) {
      const bowled = own.filter((ball) => ball.bowler === player);
      const conceded = (ball: CardBall) => (ball.extrasType === 'bye' || ball.extrasType === 'leg_bye' ? 0 : ball.runs);
      figures.bowling = {
        ...bowler,
        innings,
        dots: bowled.filter((ball) => ball.legalBall && conceded(ball) === 0).length,
        wides: bowled.filter((ball) => ball.extrasType === 'wide').length,
        noBalls: bowled.filter((ball) => ball.extrasType === 'no_ball').length,
        byOver: runsByOver(bowled, conceded),
      };
    }
  }
  return figures;
}

function runsByOver(balls: readonly CardBall[], runsOf: (ball: CardBall) => number): OverRuns[] {
  const overs = new Map<number, number>();
  for (const ball of balls) overs.set(ball.over, (overs.get(ball.over) ?? 0) + runsOf(ball));
  return [...overs].map(([over, runs]) => ({ over, runs }));
}
