// PLACEHOLDER PROBABILITIES. These are hand-written guesses, not real statistics.
// They will be replaced by the table calibrated from Cricsheet data (SPEC 3.9).

import type { DismissalKind } from '../shared/types.js';

export type OutcomeName =
  | '0' | '1' | '2' | '3' | '4' | '6'
  | 'wicket' | 'wide' | 'no_ball' | 'bye' | 'leg_bye';

export type Phase = 'powerplay' | 'middle' | 'death';

/** Overs 1 to 6, 7 to 15, and 16 to 20. */
export function phaseOf(over: number): Phase {
  if (over <= 6) return 'powerplay';
  return over <= 15 ? 'middle' : 'death';
}

export const PLACEHOLDER_OUTCOMES: Record<Phase, Record<OutcomeName, number>> = {
  powerplay: {
    '0': 0.4, '1': 0.29, '2': 0.05, '3': 0.005, '4': 0.13, '6': 0.04,
    wicket: 0.04, wide: 0.03, no_ball: 0.005, bye: 0.003, leg_bye: 0.007,
  },
  middle: {
    '0': 0.29, '1': 0.42, '2': 0.07, '3': 0.005, '4': 0.08, '6': 0.05,
    wicket: 0.045, wide: 0.025, no_ball: 0.004, bye: 0.003, leg_bye: 0.008,
  },
  death: {
    '0': 0.23, '1': 0.36, '2': 0.09, '3': 0.005, '4': 0.105, '6': 0.08,
    wicket: 0.08, wide: 0.035, no_ball: 0.005, bye: 0.003, leg_bye: 0.007,
  },
};

export const PLACEHOLDER_DISMISSALS: Record<DismissalKind, number> = {
  caught: 0.63, bowled: 0.19, lbw: 0.08, run_out: 0.08, stumped: 0.02,
};

export const PLACEHOLDER_BYE_RUNS: Record<'1' | '2' | '4', number> = {
  '1': 0.8, '2': 0.1, '4': 0.1,
};
