// The prediction rules (SPEC 3.8), used by the server and the web app. Pure functions.

import { OVERS_PER_INNINGS } from './rules.js';
import type { Match } from './types.js';

/** In order, so that neighbours in this list are adjacent buckets. */
export const BUCKETS = ['0-5', '6-10', '11+'] as const;
export type Bucket = (typeof BUCKETS)[number];

export const EXACT_POINTS = 10;
const ADJACENT_POINTS = 3;

export const bucketOf = (runs: number): Bucket => (runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+');

/** What a pick earns in an over with this many runs, extras included. */
export function pointsFor(pick: Bucket, runs: number): number {
  const distance = Math.abs(BUCKETS.indexOf(pick) - BUCKETS.indexOf(bucketOf(runs)));
  return distance === 0 ? EXACT_POINTS : distance === 1 ? ADJACENT_POINTS : 0;
}

export interface OpenOver {
  innings: 1 | 2;
  over: number;
}

/**
 * The only over that can be predicted: the next one of the active innings. It closes with its
 * first delivery, even a wide, because `currentOver` is the last over that has started. Null
 * if no match is on, or the innings' last over has started.
 */
export function openOver(
  match: Pick<Match, 'status' | 'currentInnings' | 'currentOver'>,
): OpenOver | null {
  if (match.status !== 'live' || match.currentOver >= OVERS_PER_INNINGS) return null;
  return { innings: match.currentInnings, over: match.currentOver + 1 };
}
