import { describe, expect, it } from 'vitest';
import { newCycle, nextDelivery, rebuildMatch, startMatch, type MatchState } from '../src/server/match.js';
import type { SimulatedBall } from '../src/server/simulator.js';
import { SCENARIOS, type Scenario } from '../src/shared/types.js';

const SEEDS = Array.from({ length: 200 }, (_, n) => String(n * 7919));

function play(seed: string, scenario: Scenario) {
  const cycle = newCycle(seed, 1, 1, scenario);
  let state = startMatch(cycle);
  let result: string | null = null;
  const balls: SimulatedBall[] = [];
  /** The state before each ball. */
  const states: MatchState[] = [];
  while (result === null) {
    if (balls.length > 1000) throw new Error(`Seed ${seed} never ends`);
    states.push(state);
    const next = nextDelivery(state, balls.length + 1);
    balls.push(next.ball);
    ({ state, result } = next);
  }
  return { cycle, balls, states, result };
}

const total = (balls: SimulatedBall[], innings: 1 | 2) => {
  const own = balls.filter((ball) => ball.innings === innings);
  return {
    runs: own.reduce((sum, ball) => sum + ball.runs, 0),
    wickets: own.filter((ball) => ball.wicket).length,
    legal: own.filter((ball) => ball.legalBall).length,
  };
};

describe.each(SCENARIOS)('%s', (scenario) => {
  it('follows the T20 rules for 200 seeds', () => {
    for (const seed of SEEDS) {
      const { balls } = play(seed, scenario);
      let freeHitDue = false;
      const bowlers = new Map<string, string>();
      for (const [index, ball] of balls.entries()) {
        const where = `seed ${seed}, ball ${ball.seq}`;
        if (index > 0 && balls[index - 1]!.innings !== ball.innings) freeHitDue = false;
        if (ball.freeHit !== freeHitDue) throw new Error(`Wrong free hit: ${where}`);
        if (ball.freeHit && ball.dismissal && ball.dismissal.kind !== 'run_out') throw new Error(`Out on a free hit: ${where}`);
        if (ball.dismissal && ball.runs !== 0) throw new Error(`Runs with a wicket: ${where}`);
        freeHitDue = ball.extrasType === 'no_ball' || (freeHitDue && ball.extrasType === 'wide');
        const over = `${ball.innings}.${ball.over}`;
        if ((bowlers.get(over) ?? ball.bowler) !== ball.bowler) throw new Error(`Two bowlers: ${where}`);
        bowlers.set(over, ball.bowler);
      }
      const spells = new Map<string, number>();
      let previous = '';
      for (const name of bowlers.values()) {
        spells.set(name, (spells.get(name) ?? 0) + 1);
        expect(name).not.toBe(previous);
        previous = name;
      }
      expect(Math.max(...spells.values())).toBeLessThanOrEqual(4);
      const [first, second] = [total(balls, 1), total(balls, 2)];
      expect(first.legal === 120 || first.wickets === 10).toBe(true);
      expect(second.runs > first.runs || second.legal === 120 || second.wickets === 10).toBe(true);
    }
  });

  it('depends only on the seed, the position and the state', () => {
    for (const seed of SEEDS.slice(0, 20)) {
      const { cycle, balls, states } = play(seed, scenario);
      expect(play(seed, scenario).balls).toEqual(balls);
      // As after a restart, from the stored balls alone.
      for (const at of [0, 3, Math.floor(balls.length / 2), balls.length - 1]) {
        const rebuilt = rebuildMatch(cycle, balls.slice(0, at));
        expect(rebuilt).toEqual(states[at]);
        expect(nextDelivery(rebuilt, at + 1).ball).toEqual(balls[at]);
      }
    }
    expect(new Set(SEEDS.map((seed) => JSON.stringify(play(seed, scenario).balls))).size).toBe(200);
  });
});

it('extras includes every type of extra for 200 seeds', () => {
  for (const seed of SEEDS) {
    const types = new Set(play(seed, 'extras').balls.map((ball) => ball.extrasType));
    for (const type of ['wide', 'no_ball', 'bye', 'leg_bye'] as const) expect(types).toContain(type);
  }
});

it('all_out has a side bowled out for 200 seeds', () => {
  for (const seed of SEEDS) {
    const { balls } = play(seed, 'all_out');
    expect(Math.max(total(balls, 1).wickets, total(balls, 2).wickets)).toBe(10);
  }
});

it('tie ends level for 200 seeds, and stays open until late', () => {
  const lastOvers: number[] = [];
  for (const seed of SEEDS) {
    const { balls, result } = play(seed, 'tie');
    expect(result).toBe('Match tied');
    expect(total(balls, 2).runs).toBe(total(balls, 1).runs);
    // The over in which the chase last scored.
    lastOvers.push(balls.filter((ball) => ball.runs > 0).at(-1)!.over);
  }
  expect(lastOvers.filter((over) => over >= 18).length).toBeGreaterThan(150);
});
