// The simulator against the figures from Cricsheet that its table was made from (SPEC 3.9).

import { describe, expect, it } from 'vitest';
import { CALIBRATION, SOURCE } from '../src/server/calibration.js';
import { newCycle, nextDelivery, rebuildMatch, startMatch, type MatchState } from '../src/server/match.js';
import {
  adjust, ADJUSTED, ALL_LIMIT, BATTING_TYPES, BOWLING_TYPES, ONE_LIMIT, OUTCOMES, PHASES, requiredRate, REQUIRED_RATES,
  WICKETS_IN_HAND, wicketsInHand, type Multipliers,
} from '../src/server/probabilities.js';
import { battingOf, bowlingOf } from '../src/server/profiles.js';
import { pickOne, randomFor } from '../src/server/random.js';
import { applyOutcome, availableBowlers, newInnings, simulateDelivery, startOver, type Outcome, type SimulatedBall } from '../src/server/simulator.js';
import { GRANITE_FOXES, HARBOUR_KITES, SQUADS } from '../src/server/squads.js';
import { isInningsOver } from '../src/shared/scoreboard.js';

/** Plays on to the end of the match. */
function finish(state: MatchState, seq = 1): SimulatedBall[] {
  const balls: SimulatedBall[] = [];
  for (let result: string | null = null; result === null; seq++) {
    const next = nextDelivery(state, seq);
    balls.push(next.ball);
    ({ state, result } = next);
  }
  return balls;
}

it('comes within 10% of the source over 1,000 matches', () => {
  const balls = Array.from({ length: 1000 }, (_, n) => finish(startMatch(newCycle(`calibration-${n}`, 1, 1)))).flat();
  const average = (valueOf: (ball: SimulatedBall) => number) => balls.reduce((sum, ball) => sum + valueOf(ball), 0) / 2000;
  const simulated = {
    total: average((ball) => ball.runs),
    wickets: average((ball) => (ball.wicket ? 1 : 0)),
    boundaries: average((ball) => (ball.batterRuns >= 4 ? 1 : 0)),
    extras: average((ball) => ball.extras),
  };
  for (const [name, real] of Object.entries(SOURCE.perInnings.both)) {
    const ratio = simulated[name as keyof typeof simulated] / real;
    expect(ratio, name).toBeGreaterThan(0.9);
    expect(ratio, name).toBeLessThan(1.1);
  }
});

describe('the table', () => {
  it('comes from three whole seasons, and its shares add up to 1', () => {
    expect(SOURCE.seasons).toHaveLength(3);
    expect(SOURCE.matches).toBeGreaterThan(150);
    const { outcomes, dismissals, byeRuns, bowlerChoice } = CALIBRATION;
    for (const shares of [...Object.values(outcomes), dismissals, byeRuns, ...Object.values(bowlerChoice)]) {
      expect(Object.values(shares).reduce((sum, share) => sum + share, 0)).toBeCloseTo(1, 2);
      for (const share of Object.values(shares)) expect(share).toBeGreaterThan(0);
    }
  });

  it('has no adjustment beyond its limits', () => {
    const { batting, bowling, wicketsInHand: wickets, requiredRate: required } = CALIBRATION;
    for (const each of [batting, bowling, wickets, required].flatMap((group) => Object.values<Multipliers>(group)).flatMap(Object.values)) {
      expect(each).toBeGreaterThanOrEqual(ONE_LIMIT.least);
      expect(each).toBeLessThanOrEqual(ONE_LIMIT.most);
    }
  });
});

describe('players', () => {
  it.each(SQUADS)('$team has every type, in a sensible order', ({ players }) => {
    expect(new Set(players.map(({ bats }) => bats))).toEqual(new Set(BATTING_TYPES));
    expect(new Set(players.map(({ bowls }) => bowls))).toEqual(new Set([null, ...BOWLING_TYPES]));
    const order = players.map(({ bats }) => BATTING_TYPES.indexOf(bats));
    expect(order).toEqual([...order].sort());
  });

  it('are close to their group, but not the same as each other', () => {
    for (const { name, bats, bowls } of SQUADS.flatMap(({ players }) => players)) {
      const pairs: [Multipliers, Multipliers][] = [[battingOf(name), CALIBRATION.batting[bats]]];
      if (bowls) pairs.push([bowlingOf(name), CALIBRATION.bowling[bowls]]);
      for (const [own, group] of pairs) {
        for (const each of ADJUSTED) expect(Math.abs(own[each] / group[each] - 1)).toBeLessThanOrEqual(0.0501);
      }
    }
    const [first, second] = HARBOUR_KITES.players;
    expect(battingOf(first!.name)).not.toEqual(battingOf(second!.name));
  });
});

describe('extreme situations', () => {
  it('never move a chance beyond the limits, whoever plays', () => {
    for (const phase of PHASES) for (const bats of BATTING_TYPES) for (const bowls of BOWLING_TYPES) {
      for (const wickets of WICKETS_IN_HAND) for (const required of REQUIRED_RATES) {
        const base = CALIBRATION.outcomes[phase];
        const weights = adjust(base, [
          CALIBRATION.batting[bats], CALIBRATION.bowling[bowls], CALIBRATION.wicketsInHand[wickets], CALIBRATION.requiredRate[required],
        ]);
        const all = Object.values(weights).reduce((sum, weight) => sum + weight, 0);
        for (const name of OUTCOMES) {
          expect(weights[name] / base[name]).toBeGreaterThanOrEqual(ALL_LIMIT.least - 1e-9);
          expect(weights[name] / base[name]).toBeLessThanOrEqual(ALL_LIMIT.most + 1e-9);
          // Even the likeliest outcome leaves room for the others.
          expect(weights[name] / all).toBeLessThan(0.6);
        }
        expect(weights.wicket / all).toBeLessThan(0.2);
        expect(weights['6'] / all).toBeLessThan(0.3);
      }
    }
    // Multipliers that would multiply to 16 and to 1/16.
    const base = CALIBRATION.outcomes.death;
    const four = (value: number) => adjust(base, Array(4).fill({ '6': value }))['6'] / base['6'];
    expect(four(2)).toBeCloseTo(ALL_LIMIT.most);
    expect(four(0.5)).toBeCloseTo(ALL_LIMIT.least);
  });

  it.each([1, 2, 60, 400, 1000, 100_000])('a target of %i gives a legal chase with a possible score', (target) => {
    for (let n = 0; n < 100; n++) {
      let state = newInnings(HARBOUR_KITES, GRANITE_FOXES, target);
      let position = 0;
      while (!isInningsOver(state)) {
        position++;
        state = simulateDelivery(`chase-${n}`, position, position, state).state;
      }
      // The highest real T20 totals are below 350.
      expect(state.score).toBeLessThan(350);
      expect(state.score >= target || state.legalBalls === 120 || state.wickets === 10).toBe(true);
    }
  });

  it('puts every rate and every number of wickets in a group', () => {
    expect(requiredRate(null, 0, 120)).toBe('none');
    expect([101, 141, 201, 301, 401].map((target) => requiredRate(target, 0, 120))).toEqual(['under_7', '7_to_10', '10_to_13', '13_to_18', 'over_18']);
    expect(requiredRate(1000, 0, 1)).toBe('over_18');
    expect([0, 1, 2, 3, 9].map((lost) => wicketsInHand('powerplay', lost))).toEqual(['many', 'many', 'some', 'few', 'few']);
    expect([2, 4, 5].map((lost) => wicketsInHand('middle', lost))).toEqual(['many', 'some', 'few']);
    expect([4, 6, 7].map((lost) => wicketsInHand('death', lost))).toEqual(['many', 'some', 'few']);
  });
});

it('carries on a match whose first balls came from other probabilities, from any ball', () => {
  // As when a new version is deployed: each outcome is equally likely here, and so is each bowler.
  for (let n = 0; n < 5; n++) {
    const random = randomFor(`older-${n}`, 1);
    const cycle = newCycle(`older-${n}`, 1, 1);
    const older: SimulatedBall[] = [];
    let innings = startMatch(cycle).innings;
    for (;;) {
      if (innings.legalBalls === innings.currentOver * 6) innings = startOver(innings, pickOne(random, availableBowlers(innings)));
      const outcomes: Outcome[] = [
        { type: 'runs', runs: 0 }, { type: 'runs', runs: 1 }, { type: 'runs', runs: 3 }, { type: 'runs', runs: 6 },
        { type: 'wide' }, { type: 'no_ball' }, { type: 'bye', runs: 4 }, { type: 'leg_bye', runs: 1 },
        { type: 'wicket', kind: 'run_out', playerOut: innings.nonStriker, fielder: null },
      ];
      const next = applyOutcome(innings, older.length + 1, pickOne(random, outcomes));
      if (isInningsOver(next.state)) break;
      older.push(next.ball);
      innings = next.state;
    }
    expect(older.length).toBeGreaterThan(20);
    for (let count = 0; count <= older.length; count++) {
      const stored = older.slice(0, count);
      const more = finish(rebuildMatch(cycle, stored), count + 1);
      expect(more[0]!.seq).toBe(count + 1);
      const bowlers = new Map([...stored, ...more].filter(({ innings }) => innings === 1).map(({ over, bowler }) => [over, bowler]));
      for (const name of bowlers.values()) expect([...bowlers.values()].filter((each) => each === name).length).toBeLessThanOrEqual(4);
    }
  }
});
