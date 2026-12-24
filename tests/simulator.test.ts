import { describe, expect, it } from 'vitest';
import {
  applyOutcome,
  newInnings,
  simulateDelivery,
  type InningsState,
  type Outcome,
  type SimulatedBall,
} from '../src/server/simulator.js';
import { GRANITE_FOXES, HARBOUR_KITES, SQUADS } from '../src/server/squads.js';
import { formatOvers, oversAfter } from '../src/shared/rules.js';
import { isInningsOver } from '../src/shared/scoreboard.js';

function playInnings(seed: string) {
  let state = newInnings(HARBOUR_KITES, GRANITE_FOXES);
  const balls: SimulatedBall[] = [];
  while (!isInningsOver(state)) {
    const next = simulateDelivery(seed, balls.length + 1, balls.length + 1, state);
    balls.push(next.ball);
    state = next.state;
  }
  return { balls, state };
}

/** Plays scripted outcomes with one bowler, for testing the rules alone. */
function script(outcomes: Outcome[], start: Partial<InningsState> = {}) {
  let state: InningsState = {
    ...newInnings(HARBOUR_KITES, GRANITE_FOXES),
    currentOver: 1,
    bowler: 'Bram Lindenroy',
    ...start,
  };
  const balls = outcomes.map((outcome, index) => {
    const next = applyOutcome(state, index + 1, outcome);
    state = next.state;
    return next.ball;
  });
  return { balls, state };
}

const [first, second, third] = HARBOUR_KITES.players.map((player) => player.name) as [
  string,
  string,
  string,
];
const dot: Outcome = { type: 'runs', runs: 0 };
const single: Outcome = { type: 'runs', runs: 1 };
const wide: Outcome = { type: 'wide' };
const noBall: Outcome = { type: 'no_ball' };
const bowled: Outcome = { type: 'wicket', kind: 'bowled', playerOut: first, fielder: null };
const runOut = (playerOut: string): Outcome => ({
  type: 'wicket',
  kind: 'run_out',
  playerOut,
  fielder: 'Silas Cragwell',
});

describe('squads', () => {
  it('has four teams, with no name used twice', () => {
    expect(new Set(SQUADS.map((squad) => squad.team)).size).toBe(4);
    const names = SQUADS.flatMap((squad) => squad.players.map((player) => player.name));
    expect(new Set(names).size).toBe(44);
  });

  it.each(SQUADS)('$team has 11 players and at least 5 bowlers', (squad) => {
    expect(new Set(squad.players.map((player) => player.name)).size).toBe(11);
    expect(squad.players.filter((player) => player.bowls).length).toBeGreaterThanOrEqual(5);
    expect(squad.players.map((player) => player.name)).toContain(squad.wicketKeeper);
  });
});

describe('seed', () => {
  it('gives the same innings for the same seed', () => {
    expect(playInnings('seed-a')).toEqual(playInnings('seed-a'));
  });

  it('gives different innings for different seeds', () => {
    const innings = ['a', 'b', 'c', 'd', 'e'].map((seed) => JSON.stringify(playInnings(seed).balls));
    expect(new Set(innings).size).toBe(5);
  });
});

it('keeps every rule across 1,000 innings', () => {
  const seen = new Set<string>();
  let freeHits = 0;

  for (let n = 0; n < 1000; n++) {
    const { balls, state } = playInnings(`innings-${n}`);
    const legal = balls.filter((ball) => ball.legalBall).length;
    const wickets = balls.filter((ball) => ball.wicket).length;

    expect(legal).toBeLessThanOrEqual(120);
    expect(wickets).toBeLessThanOrEqual(10);
    expect(legal === 120 || wickets === 10).toBe(true);
    expect(state.legalBalls).toBe(legal);
    expect(state.wickets).toBe(wickets);
    expect(state.score).toBe(balls.reduce((sum, ball) => sum + ball.runs, 0));

    const bowlerOfOver = new Map<number, string>();
    let freeHitDue = false;
    for (const ball of balls) {
      const bowler = bowlerOfOver.get(ball.over) ?? ball.bowler;
      if (ball.bowler !== bowler) throw new Error(`Two bowlers in over ${ball.over}, innings ${n}`);
      bowlerOfOver.set(ball.over, bowler);

      if (ball.freeHit !== freeHitDue) throw new Error(`Wrong free hit at ${ball.seq}, innings ${n}`);
      if (ball.freeHit && ball.dismissal && ball.dismissal.kind !== 'run_out') {
        throw new Error(`Out on a free hit at ${ball.seq}, innings ${n}`);
      }
      freeHitDue = ball.extrasType === 'no_ball' || (freeHitDue && ball.extrasType === 'wide');
      if (ball.freeHit) freeHits++;
      seen.add(ball.wicket ? 'wicket' : (ball.extrasType ?? String(ball.batterRuns)));
    }

    const bowlers = [...bowlerOfOver.values()];
    for (const name of new Set(bowlers)) {
      expect(bowlers.filter((bowler) => bowler === name).length).toBeLessThanOrEqual(4);
    }
    expect(bowlers.some((name, i) => i > 0 && name === bowlers[i - 1])).toBe(false);
  }

  // Proves that the checks above met every kind of delivery.
  expect([...seen].sort()).toEqual(
    ['0', '1', '2', '3', '4', '6', 'bye', 'leg_bye', 'no_ball', 'wicket', 'wide'].sort(),
  );
  expect(freeHits).toBeGreaterThan(0);
});

describe('extras', () => {
  it('does not count wides and no-balls as legal balls', () => {
    const { balls, state } = script([wide, noBall, dot]);
    expect(balls.map((ball) => ball.legalBall)).toEqual([false, false, true]);
    expect(balls.map((ball) => `${ball.over}.${ball.ball}`)).toEqual(['1.1', '1.1', '1.1']);
    expect(state.legalBalls).toBe(1);
    expect(state.score).toBe(2);
  });

  it('counts byes and leg-byes as legal balls and extras', () => {
    const { balls, state } = script([{ type: 'bye', runs: 4 }, { type: 'leg_bye', runs: 1 }]);
    expect(balls.map((ball) => [ball.runs, ball.batterRuns, ball.extras])).toEqual([
      [4, 0, 4],
      [1, 0, 1],
    ]);
    expect(state.legalBalls).toBe(2);
  });
});

describe('free hits', () => {
  it('follows a no-ball and lasts for one legal ball', () => {
    const { balls } = script([noBall, dot, dot]);
    expect(balls.map((ball) => ball.freeHit)).toEqual([false, true, false]);
  });

  it('carries over a wide or another no-ball', () => {
    const { balls } = script([noBall, wide, noBall, wide, dot, dot]);
    expect(balls.map((ball) => ball.freeHit)).toEqual([false, true, true, true, true, false]);
  });

  it.each(['bowled', 'caught', 'lbw', 'stumped'] as const)('does not allow %s', (kind) => {
    const { balls, state } = script([
      noBall,
      { type: 'wicket', kind, playerOut: first, fielder: null },
    ]);
    expect(balls[1]).toMatchObject({ wicket: false, dismissal: null, runs: 0, legalBall: true });
    expect(state).toMatchObject({ wickets: 0, striker: first });
  });

  it('allows a run-out', () => {
    const { balls, state } = script([noBall, runOut(first)]);
    expect(balls[1]).toMatchObject({ freeHit: true, wicket: true, runs: 0 });
    expect(state.wickets).toBe(1);
  });
});

describe('strike', () => {
  it.each([
    [1, second],
    [2, first],
    [3, second],
    [4, first],
    [6, first],
  ] as const)('after %i runs is with %s', (runs, striker) => {
    expect(script([{ type: 'runs', runs }]).state.striker).toBe(striker);
  });

  it('changes at the end of an over', () => {
    expect(script(Array(6).fill(dot)).state.striker).toBe(second);
  });

  it('stays with the batter who takes a single off the last ball', () => {
    expect(script([dot, dot, dot, dot, dot, single]).state.striker).toBe(first);
  });

  it('changes on odd byes, but not on a wide or no-ball', () => {
    expect(script([{ type: 'bye', runs: 1 }]).state.striker).toBe(second);
    expect(script([wide]).state.striker).toBe(first);
    expect(script([noBall]).state.striker).toBe(first);
  });
});

describe('wickets', () => {
  it('brings the new batter in for the striker', () => {
    expect(script([bowled]).state).toMatchObject({ striker: third, nonStriker: second });
  });

  it('brings the new batter in for a non-striker who is run out', () => {
    expect(script([runOut(second)]).state).toMatchObject({ striker: first, nonStriker: third });
  });

  it('ends the innings at the tenth', () => {
    const { state } = script([bowled], { wickets: 9, nextBatter: 11 });
    expect(isInningsOver(state)).toBe(true);
    expect(() => simulateDelivery('any', 1, 1, state)).toThrow();
  });
});

it.each([
  [0, '0.0'],
  [31, '5.1'],
  [35, '5.5'],
  [36, '6.0'],
  [75, '12.3'],
  [78, '13.0'],
  [120, '20.0'],
])('shows %i legal balls as %s', (legalBalls, text) => {
  expect(formatOvers(legalBalls)).toBe(text);
});

it.each([
  [1, 1, false, '0.0'],
  [5, 5, true, '4.5'],
  [5, 6, true, '5.0'],
  [6, 1, true, '5.1'],
  [20, 6, true, '20.0'],
])('labels over %i ball %i (legal: %s) as %s', (over, ball, legalBall, text) => {
  expect(oversAfter({ over, ball, legalBall })).toBe(text);
});
