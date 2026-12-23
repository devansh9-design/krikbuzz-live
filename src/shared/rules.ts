export const BALLS_PER_OVER = 6;
export const OVERS_PER_INNINGS = 20;
export const MAX_OVERS_PER_BOWLER = 4;
export const MAX_WICKETS = 10;

/** One rule for both sides: the server refuses the next ball, the page disables its button. */
export function isInningsOver(innings: { wickets: number; legalBalls: number }): boolean {
  return (
    innings.wickets >= MAX_WICKETS ||
    innings.legalBalls >= OVERS_PER_INNINGS * BALLS_PER_OVER
  );
}
