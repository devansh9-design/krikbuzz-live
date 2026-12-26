// How the chance of each outcome is worked out from the table in calibration.ts (SPEC 3.9).
// scripts/calibrate.mjs uses the same code to make that table, so the two can't drift apart.

import type { DismissalKind } from '../shared/types.js';

export const OUTCOMES = ['0', '1', '2', '3', '4', '6', 'wicket', 'wide', 'no_ball', 'bye', 'leg_bye'] as const;
export type OutcomeName = (typeof OUTCOMES)[number];

/** Outcomes that adjustments change. The others are too rare to measure for small groups. */
export const ADJUSTED = ['0', '1', '2', '4', '6', 'wicket', 'wide'] as const satisfies readonly OutcomeName[];

export const PHASES = ['powerplay', 'middle', 'death'] as const;
export type Phase = (typeof PHASES)[number];

export const BATTING_TYPES = ['opener', 'anchor', 'finisher', 'lower_order'] as const;
export type BattingType = (typeof BATTING_TYPES)[number];

export const BOWLING_TYPES = ['new_ball', 'middle_overs', 'death_overs', 'spin'] as const;
export type BowlingType = (typeof BOWLING_TYPES)[number];

/** How many wickets are in hand for this stage of the innings. */
export const WICKETS_IN_HAND = ['many', 'some', 'few'] as const;
export type WicketsInHand = (typeof WICKETS_IN_HAND)[number];

/** Runs an over still needed. "none" is the first innings, which has no target. */
export const REQUIRED_RATES = ['none', 'under_7', '7_to_10', '10_to_13', '13_to_18', 'over_18'] as const;
export type RequiredRate = (typeof REQUIRED_RATES)[number];

export type Weights = Record<OutcomeName, number>;
export type Multipliers = Record<(typeof ADJUSTED)[number], number>;

export interface Calibration {
  outcomes: Record<Phase, Weights>;
  dismissals: Record<DismissalKind, number>;
  byeRuns: Record<'1' | '2' | '4', number>;
  batting: Record<BattingType, Multipliers>;
  bowling: Record<BowlingType, Multipliers>;
  wicketsInHand: Record<WicketsInHand, Multipliers>;
  requiredRate: Record<RequiredRate, Multipliers>;
  /** How often each type of bowler is chosen for an over, compared with the other types. */
  bowlerChoice: Record<Phase, Record<BowlingType, number>>;
}

/** No single adjustment goes beyond these, and neither do all of them together. */
export const ONE_LIMIT = { least: 0.5, most: 2 } as const;
export const ALL_LIMIT = { least: 0.3, most: 3 } as const;

export const within = (value: number, { least, most }: { least: number; most: number }) =>
  Math.min(most, Math.max(least, value));

/** Overs 1 to 6, 7 to 15, and 16 to 20. */
export function phaseOf(over: number): Phase {
  if (over <= 6) return 'powerplay';
  return over <= 15 ? 'middle' : 'death';
}

/** The most wickets lost with "many" in hand, and with "some". */
const LOST: Record<Phase, readonly [number, number]> = { powerplay: [1, 2], middle: [2, 4], death: [4, 6] };

export function wicketsInHand(phase: Phase, lost: number): WicketsInHand {
  const [many, some] = LOST[phase];
  if (lost <= many) return 'many';
  return lost <= some ? 'some' : 'few';
}

export function requiredRate(target: number | null, score: number, ballsLeft: number): RequiredRate {
  if (target === null) return 'none';
  const rate = ((target - score) * 6) / ballsLeft;
  if (rate < 7) return 'under_7';
  if (rate < 10) return '7_to_10';
  if (rate < 13) return '10_to_13';
  return rate < 18 ? '13_to_18' : 'over_18';
}

/** Multiplies the phase's chances by every adjustment, within the limits. They need not add up to 1. */
export function adjust(base: Weights, adjustments: readonly Partial<Weights>[]): Weights {
  const weights = { ...base };
  for (const name of ADJUSTED) {
    const all = adjustments.reduce((product, each) => product * (each[name] ?? 1), 1);
    weights[name] *= within(all, ALL_LIMIT);
  }
  return weights;
}
