import { newCycle, nextDelivery, startMatch, type MatchState } from '../src/server/match.js';
import type { SimulatedBall } from '../src/server/simulator.js';
import type { Scenario } from '../src/shared/types.js';

/** Simulates a whole match without a database. */
export function play(seed: string, scenario: Scenario) {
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
