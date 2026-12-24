import type { Ball } from './types.js';

export const BALLS_PER_OVER = 6;
export const OVERS_PER_INNINGS = 20;
export const MAX_OVERS_PER_BOWLER = 4;
export const MAX_WICKETS = 10;

/** Cricket text: 75 legal balls is "12.3", and 78 is "13.0". */
export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

/** The innings' overs text just after this ball, so the sixth legal ball of over 5 is "5.0". */
export function oversAfter(ball: Pick<Ball, 'over' | 'ball' | 'legalBall'>): string {
  return formatOvers((ball.over - 1) * BALLS_PER_OVER + ball.ball - (ball.legalBall ? 0 : 1));
}
