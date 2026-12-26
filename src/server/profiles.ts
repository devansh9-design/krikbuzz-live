// How good each fictional player is (SPEC 3.9): the figures of their type, which come from a group
// of real players, with a small variation of their own.

import { CALIBRATION } from './calibration.js';
import type { Multipliers } from './probabilities.js';
import { randomFor } from './random.js';
import { SQUADS } from './squads.js';

/** At most 5% more or less than the group. */
const VARIATION = 0.05;

interface Profile {
  batting: Multipliers;
  /** Null for a player who doesn't bowl. */
  bowling: Multipliers | null;
}

const PROFILES = new Map<string, Profile>(
  SQUADS.flatMap(({ players }) => players).map(({ name, bats, bowls }) => {
    // It depends only on the name, so it is the same in every match and after every restart.
    const random = randomFor(name, 'profile');
    const vary = (group: Multipliers): Multipliers => {
      const own = () => 1 + (random() * 2 - 1) * VARIATION;
      return { ...group, '4': group['4'] * own(), '6': group['6'] * own(), wicket: group.wicket * own() };
    };
    return [name, { batting: vary(CALIBRATION.batting[bats]), bowling: bowls && vary(CALIBRATION.bowling[bowls]) }];
  }),
);

function profileOf(name: string): Profile {
  const profile = PROFILES.get(name);
  if (!profile) throw new Error(`There is no player called ${name}`);
  return profile;
}

export const battingOf = (name: string): Multipliers => profileOf(name).batting;

export function bowlingOf(name: string): Multipliers {
  const { bowling } = profileOf(name);
  if (!bowling) throw new Error(`${name} doesn't bowl`);
  return bowling;
}
