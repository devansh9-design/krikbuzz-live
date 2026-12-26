// The match summary of the Live and Replay views, worked out from the balls so far. Pure, like the
// scorecard, which gives it every player's figures.

import { BALLS_PER_OVER, OVERS_PER_INNINGS } from '../shared/rules.js';
import { addBall, endsAfter, isInningsOver, newScoreboard, runRate } from '../shared/scoreboard.js';
import { scorecardOf, type BatterLine, type BowlerLine, type CardBall, type FallenWicket } from '../shared/scorecard.js';
import type { Ball } from '../shared/types.js';

const RECENT_BALLS = 12;
const LAST_OVERS_BALLS = 5 * BALLS_PER_OVER;

export type SummaryBall = CardBall & Pick<Ball, 'ball'>;

export interface CurrentBatter {
  /** Null for a new batter, whose name is only known from their first ball. */
  line: BatterLine | null;
  facesNext: boolean;
}

/** Everything but the chase is about the current innings, so it is empty before its first ball. */
export interface MatchSummary<B> {
  /** In batting order, a new batter last. After the match, those who weren't out. */
  batters: CurrentBatter[];
  /** The bowler of the last ball, then the bowler of the over before. */
  bowlers: BowlerLine[];
  /** Since the last wicket, extras included. Null when nobody is batting with anybody. */
  partnership: { runs: number; balls: number } | null;
  lastWicket: (FallenWicket & Pick<BatterLine, 'runs' | 'balls' | 'howOut'>) | null;
  /** Null before 30 legal balls. */
  lastFive: { runs: number; wickets: number } | null;
  /** The last 12 deliveries, oldest first, in a list for each over. */
  recent: B[][];
  /** Null unless a chase is on. */
  chase: { runs: number; balls: number; requiredRate: number } | null;
}

const sum = (balls: readonly SummaryBall[]) => ({
  runs: balls.reduce((total, ball) => total + ball.runs, 0),
  balls: balls.filter((ball) => ball.legalBall).length,
  wickets: balls.filter((ball) => ball.wicket).length,
});

/** `balls` are those of one match, in order. Null before the first one. */
export function summaryOf<B extends SummaryBall>(balls: readonly B[]): MatchSummary<B> | null {
  if (balls.length === 0) return null;
  const board = balls.reduce(addBall, newScoreboard());
  // The first innings gives way to the second at once, so only a finished match is over.
  const hasEnded = isInningsOver(board);
  const ballsLeft = OVERS_PER_INNINGS * BALLS_PER_OVER - board.legalBalls;
  const runsNeeded = board.target === null ? 0 : board.target - board.score;
  const chase = board.target === null || hasEnded
    ? null
    : { runs: runsNeeded, balls: ballsLeft, requiredRate: runRate(runsNeeded, ballsLeft) };

  const own = balls.filter(({ innings }) => innings === board.innings);
  const last = own.at(-1);
  if (!last) return { batters: [], bowlers: [], partnership: null, lastWicket: null, lastFive: null, recent: [], chase };

  const { batting, bowling, fallOfWickets } = scorecardOf(own)[0]!;
  const batters = endsAfter(last, null)
    .map((player, end) => ({ line: batting.find((line) => line.player === player) ?? null, facesNext: end === 0 && !hasEnded }))
    // After the match, nobody comes in.
    .filter(({ line }) => line !== null || !hasEnded)
    .sort((a, b) => placeOf(a) - placeOf(b));
  function placeOf({ line }: CurrentBatter): number {
    return line ? batting.indexOf(line) : batting.length;
  }

  const before = own.filter(({ over }) => over < last.over).at(-1);
  const bowlers = [last, before].flatMap((ball) => bowling.filter(({ player }) => player === ball?.bowler));

  const fallen = fallOfWickets.at(-1);
  const out = batting.find(({ player }) => player === fallen?.player);
  const { runs, balls: faced } = sum(own.slice(own.map(({ wicket }) => wicket).lastIndexOf(true) + 1));

  return {
    batters,
    bowlers,
    partnership: batters.length === 2 ? { runs, balls: faced } : null,
    lastWicket: fallen && out ? { ...fallen, runs: out.runs, balls: out.balls, howOut: out.howOut } : null,
    lastFive: lastFiveOf(own),
    recent: byOver(own.slice(-RECENT_BALLS)),
    chase,
  };
}

/** Everything after the legal ball before the last 30, so a wide that opened those overs counts. */
function lastFiveOf(own: readonly SummaryBall[]): MatchSummary<never>['lastFive'] {
  const legal = own.flatMap((ball, index) => (ball.legalBall ? [index] : []));
  if (legal.length < LAST_OVERS_BALLS) return null;
  const { runs, wickets } = sum(own.slice((legal.at(-LAST_OVERS_BALLS - 1) ?? -1) + 1));
  return { runs, wickets };
}

function byOver<B extends SummaryBall>(balls: readonly B[]): B[][] {
  const overs: B[][] = [];
  for (const ball of balls) {
    if (overs.at(-1)?.[0]!.over === ball.over) overs.at(-1)!.push(ball);
    else overs.push([ball]);
  }
  return overs;
}
