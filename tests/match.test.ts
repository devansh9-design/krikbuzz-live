import { describe, expect, it } from 'vitest';
import {
  battingTeam,
  newCycle,
  nextDelivery,
  rebuildMatch,
  resultOf,
  startMatch,
  type Cycle,
} from '../src/server/match.js';
import {
  applyOutcome,
  newInnings,
  startOver,
  type InningsState,
  type Outcome,
  type SimulatedBall,
} from '../src/server/simulator.js';
import { GRANITE_FOXES, HARBOUR_KITES } from '../src/server/squads.js';
import { addBall, isInningsOver, newScoreboard } from '../src/shared/scoreboard.js';

function playMatch(cycle: Cycle) {
  let state = startMatch(cycle);
  let result: string | null = null;
  const balls: SimulatedBall[] = [];
  while (result === null) {
    const next = nextDelivery(state, cycle.firstSeq + balls.length);
    balls.push(next.ball);
    ({ state, result } = next);
  }
  return { balls, result, final: state.innings };
}

const sum = (balls: SimulatedBall[]) => balls.reduce((total, ball) => total + ball.runs, 0);
const legalCount = (balls: SimulatedBall[]) => balls.filter((ball) => ball.legalBall).length;
const outCount = (balls: SimulatedBall[]) => balls.filter((ball) => ball.wicket).length;

it('plays 1,000 legal matches, with the right winner', () => {
  const teams = new Set<string>();
  const results = new Set<string>();

  for (let n = 0; n < 1000; n++) {
    const cycle = newCycle(`match-${n}`, 1, 1);
    const { balls, result } = playMatch(cycle);
    const first = balls.filter((ball) => ball.innings === 1);
    const second = balls.filter((ball) => ball.innings === 2);
    expect(balls).toEqual([...first, ...second]);
    expect(balls.map((ball) => ball.seq)).toEqual(balls.map((_, index) => index + 1));

    const [batsFirst, chases] = [battingTeam(cycle, 1), battingTeam(cycle, 2)];
    expect([batsFirst, chases].sort()).toEqual([cycle.team1, cycle.team2].sort());
    expect(new Set(first.map((ball) => ball.battingTeam))).toEqual(new Set([batsFirst]));
    expect(new Set(second.map((ball) => ball.battingTeam))).toEqual(new Set([chases]));

    expect(legalCount(first) === 120 || outCount(first) === 10).toBe(true);
    const target = sum(first) + 1;
    const chased = sum(second);
    // The chase ends exactly when the target is reached, never a ball later.
    expect(sum(second.slice(0, -1))).toBeLessThan(target);
    expect(chased >= target || legalCount(second) === 120 || outCount(second) === 10).toBe(true);

    if (chased >= target) {
      expect(result).toMatch(new RegExp(`^${chases} won by ${10 - outCount(second)} wickets?$`));
      results.add('wickets');
    } else if (chased === target - 1) {
      expect(result).toBe('Match tied');
      results.add('tie');
    } else {
      expect(result).toMatch(new RegExp(`^${batsFirst} won by ${target - 1 - chased} runs?$`));
      results.add('runs');
    }
    teams.add(batsFirst);
  }

  // Proves that the checks above met every team and every kind of result.
  expect(teams.size).toBe(4);
  expect([...results].sort()).toEqual(['runs', 'tie', 'wickets']);
});

it('gives the same scoreboard from the balls alone as the server has, after every ball', () => {
  for (let n = 0; n < 300; n++) {
    let state = startMatch(newCycle(`board-${n}`, 1, 1));
    let board = newScoreboard();
    for (let seq = 1, result: string | null = null; result === null; seq++) {
      const next = nextDelivery(state, seq);
      ({ state, result } = next);
      board = addBall(board, next.ball);
      const { innings, target, score, wickets, legalBalls, currentOver } = state.innings;
      expect(board).toEqual({ innings, target, score, wickets, legalBalls, currentOver });
    }
  }
});

it('gives the same match for the same seed, wherever its seq starts', () => {
  const strip = (cycle: Cycle) => playMatch(cycle).balls.map((ball) => ({ ...ball, seq: 0 }));
  expect(strip(newCycle('same', 1, 1))).toEqual(strip(newCycle('same', 9, 5001)));
  expect(strip(newCycle('same', 1, 1))).not.toEqual(strip(newCycle('other', 1, 1)));
});

describe('toss', () => {
  it.each([
    ['A', 'bat', 'A', 'B'],
    ['A', 'bowl', 'B', 'A'],
    ['B', 'bat', 'B', 'A'],
    ['B', 'bowl', 'A', 'B'],
  ] as const)('%s wins and chooses to %s', (tossWinner, tossDecision, first, second) => {
    const toss = { team1: 'A', team2: 'B', tossWinner, tossDecision };
    expect([battingTeam(toss, 1), battingTeam(toss, 2)]).toEqual([first, second]);
  });
});

describe('chase', () => {
  const chase = (start: Partial<InningsState>): InningsState => ({
    ...startOver(newInnings(HARBOUR_KITES, GRANITE_FOXES, 151), 'Bram Lindenroy'),
    ...start,
  });
  const after = (state: InningsState, outcome: Outcome) => applyOutcome(state, 1, outcome).state;
  const run = (runs: 0 | 1 | 2 | 3 | 4 | 6): Outcome => ({ type: 'runs', runs });

  it('ends mid-over when the target is passed', () => {
    const state = after(chase({ score: 149, wickets: 5, legalBalls: 2 }), run(4));
    expect(isInningsOver(state)).toBe(true);
    expect(resultOf(state, 151)).toBe('Harbour Kites won by 5 wickets');
  });

  it('can be won by a wide', () => {
    const state = after(chase({ score: 150, wickets: 9, legalBalls: 5 }), { type: 'wide' });
    expect(isInningsOver(state)).toBe(true);
    expect(resultOf(state, 151)).toBe('Harbour Kites won by 1 wicket');
  });

  it('continues with the scores level', () => {
    expect(isInningsOver(after(chase({ score: 149, legalBalls: 2 }), run(1)))).toBe(false);
  });

  it.each([
    [150, 'Match tied'],
    [149, 'Granite Foxes won by 1 run'],
    [100, 'Granite Foxes won by 50 runs'],
  ])('with %i after 20 overs: %s', (score, result) => {
    const state = after(chase({ score, legalBalls: 119 }), run(0));
    expect(isInningsOver(state)).toBe(true);
    expect(resultOf(state, 151)).toBe(result);
  });

  it('is lost when all out', () => {
    const last = chase({ score: 90, wickets: 9, legalBalls: 50, nextBatter: 11 });
    const out: Outcome = { type: 'wicket', kind: 'bowled', playerOut: last.striker, fielder: null };
    const state = after(last, out);
    expect(isInningsOver(state)).toBe(true);
    expect(resultOf(state, 151)).toBe('Granite Foxes won by 60 runs');
  });
});

describe('rebuilding', () => {
  it('gives the uninterrupted state after every ball of 50 matches', () => {
    for (let n = 0; n < 50; n++) {
      const cycle = newCycle(`rebuild-${n}`, 1, 101);
      const balls: SimulatedBall[] = [];
      let state = startMatch(cycle);
      for (;;) {
        expect(rebuildMatch(cycle, balls)).toEqual(state);
        const next = nextDelivery(state, cycle.firstSeq + balls.length);
        if (next.result !== null) break;
        balls.push(next.ball);
        state = next.state;
      }
    }
  });

  it('refuses a missing or altered ball', () => {
    const cycle = newCycle('damaged', 1, 1);
    const balls = playMatch(cycle).balls.slice(0, 60);
    expect(() => rebuildMatch(cycle, balls.filter((_, index) => index !== 20))).toThrow('Stored ball');
    const altered = { ...balls[20]!, striker: 'Nobody' };
    expect(() => rebuildMatch(cycle, balls.map((ball, index) => (index === 20 ? altered : ball)))).toThrow('Stored ball');
  });
});
