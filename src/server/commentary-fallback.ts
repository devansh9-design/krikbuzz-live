// Plain lines for when Gemini has none. Built only from the ball's facts, and always marked
// "fallback", never "ai" (SPEC 3.11).

import { surname, type BallFacts } from './commentary-check.js';

type Line = (names: { bowler: string; batter: string; out: string; by: string }, runs: number) => string;

const s = (runs: number) => (runs === 1 ? '' : 's');

const BANK: Record<string, Line[]> = {
  '0': [
    ({ bowler, batter }) => `${bowler} to ${batter}, no run.`,
    ({ bowler, batter }) => `Dot ball from ${bowler} to ${batter}.`,
    ({ bowler, batter }) => `${batter} takes no run off ${bowler}.`,
  ],
  runs: [
    ({ bowler, batter }, runs) => `${bowler} to ${batter}, ${runs} run${s(runs)}.`,
    ({ bowler, batter }, runs) => `${batter} takes ${runs} run${s(runs)} off ${bowler}.`,
  ],
  '4': [
    ({ bowler, batter }) => `${batter} hits ${bowler} for four.`,
    ({ bowler, batter }) => `${bowler} to ${batter}, four runs.`,
  ],
  '6': [
    ({ bowler, batter }) => `${batter} hits ${bowler} for six.`,
    ({ bowler, batter }) => `${bowler} to ${batter}, six runs.`,
  ],
  wide: [({ bowler, batter }) => `${bowler} to ${batter}, a wide, one extra.`],
  no_ball: [({ bowler, batter }) => `${bowler} to ${batter}, a no-ball, one extra.`],
  bye: [({ bowler, batter }, runs) => `${bowler} to ${batter}, ${runs} bye${s(runs)}.`],
  leg_bye: [({ bowler, batter }, runs) => `${bowler} to ${batter}, ${runs} leg-bye${s(runs)}.`],
  bowled: [({ bowler, out }) => `${out} is out, bowled by ${bowler}.`],
  lbw: [({ bowler, out }) => `${out} is out, lbw to ${bowler}.`],
  caught: [({ bowler, out, by }) => `${out} is out, caught by ${by} off ${bowler}.`],
  own_catch: [({ bowler, out }) => `${out} is out, caught and bowled by ${bowler}.`],
  stumped: [({ bowler, out, by }) => `${out} is out, stumped by ${by} off ${bowler}.`],
  run_out: [({ out, by }) => `${out} is run out by ${by}.`],
};

function kindOf({ dismissal, extrasType, batterRuns, bowler }: BallFacts): string {
  if (dismissal) return dismissal.kind === 'caught' && dismissal.fielder === bowler ? 'own_catch' : dismissal.kind;
  if (extrasType) return extrasType;
  return BANK[batterRuns] ? String(batterRuns) : 'runs';
}

/** `seq` only chooses the wording, so that the same ball always gets the same line. */
export function fallbackLine(ball: BallFacts, seq: number): string {
  const { bowler, striker, dismissal, batterRuns, extras } = ball;
  const lines = BANK[kindOf(ball)]!;
  const names = {
    bowler: surname(bowler), batter: surname(striker), out: surname(dismissal?.playerOut ?? ''), by: surname(dismissal?.fielder ?? ''),
  };
  return lines[seq % lines.length]!(names, batterRuns + extras);
}
