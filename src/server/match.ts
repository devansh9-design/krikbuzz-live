// One T20 match as pure functions: no clock, network or database. Rules: SPEC 3.7 and 3.9.

import { BALLS_PER_OVER, MAX_WICKETS } from '../shared/rules.js';
import { closeInnings, isInningsOver } from '../shared/scoreboard.js';
import type { Ball, Scenario } from '../shared/types.js';
import { pickOne, randomFor } from './random.js';
import {
  applyOutcome,
  newInnings,
  simulateDelivery,
  startOver,
  type InningsState,
  type Outcome,
  type SimulatedBall,
} from './simulator.js';
import { squadOf, SQUADS, VENUES } from './squads.js';

/** What is fixed before a match's first ball. */
export interface Cycle {
  cycleNo: number;
  /** Secret: never log it or return it. */
  seed: string;
  scenario: Scenario;
  team1: string;
  team2: string;
  venue: string;
  tossWinner: string;
  tossDecision: 'bat' | 'bowl';
  firstSeq: number;
}

export interface MatchState {
  cycle: Cycle;
  innings: InningsState;
}

export interface MatchDelivery {
  ball: SimulatedBall;
  state: MatchState;
  /** Set when this ball ends the match. */
  result: string | null;
}

export function newCycle(
  seed: string,
  cycleNo: number,
  firstSeq: number,
  scenario: Scenario = 'standard',
): Cycle {
  const random = randomFor(seed, 'setup');
  const team1 = pickOne(random, SQUADS).team;
  const team2 = pickOne(random, SQUADS.filter((squad) => squad.team !== team1)).team;
  return {
    cycleNo,
    seed,
    scenario,
    team1,
    team2,
    venue: pickOne(random, VENUES),
    tossWinner: pickOne(random, [team1, team2]),
    tossDecision: pickOne(random, ['bat', 'bowl'] as const),
    firstSeq,
  };
}

type Toss = Pick<Cycle, 'team1' | 'team2' | 'tossWinner' | 'tossDecision'>;

export function battingTeam(toss: Toss, innings: 1 | 2): string {
  const loser = toss.tossWinner === toss.team1 ? toss.team2 : toss.team1;
  const batsFirst = toss.tossDecision === 'bat' ? toss.tossWinner : loser;
  const batsSecond = batsFirst === toss.team1 ? toss.team2 : toss.team1;
  return innings === 1 ? batsFirst : batsSecond;
}

export function startMatch(cycle: Cycle): MatchState {
  return {
    cycle,
    innings: newInnings(squadOf(battingTeam(cycle, 1)), squadOf(battingTeam(cycle, 2))),
  };
}

export function nextDelivery({ cycle, innings }: MatchState, seq: number): MatchDelivery {
  const position = seq - cycle.firstSeq + 1;
  const { ball, state } = simulateDelivery(cycle.seed, position, seq, innings, cycle.scenario);
  return { ball, ...afterBall(cycle, state) };
}

/** Moves on to the second innings, or works out the result, when an innings has ended. */
function afterBall(cycle: Cycle, innings: InningsState): Omit<MatchDelivery, 'ball'> {
  if (!isInningsOver(innings)) return { state: { cycle, innings }, result: null };
  if (innings.target === null) {
    const { target } = closeInnings(innings);
    const chase = newInnings(innings.bowling, innings.batting, target);
    return { state: { cycle, innings: chase }, result: null };
  }
  return { state: { cycle, innings }, result: resultOf(innings, innings.target) };
}

export function resultOf(chase: InningsState, target: number): string {
  const margin = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
  if (chase.score >= target) {
    return `${chase.batting.team} won by ${margin(MAX_WICKETS - chase.wickets, 'wicket')}`;
  }
  if (chase.score === target - 1) return 'Match tied';
  return `${chase.bowling.team} won by ${margin(target - 1 - chase.score, 'run')}`;
}

/** The facts of a stored ball that are needed to rebuild a match. */
export type StoredFacts = Pick<
  Ball,
  | 'seq' | 'innings' | 'over' | 'ball' | 'striker' | 'nonStriker' | 'bowler'
  | 'batterRuns' | 'extras' | 'extrasType' | 'legalBall' | 'freeHit' | 'dismissal'
>;

/**
 * Rebuilds an unfinished match from its stored balls. Each ball goes through the same rules
 * as when it was bowled, and must fit them, so damaged history is reported, not continued.
 */
export function rebuildMatch(cycle: Cycle, balls: readonly StoredFacts[]): MatchState {
  let state = startMatch(cycle);
  balls.forEach((stored, index) => {
    const seq = cycle.firstSeq + index;
    let { innings } = state;
    if (innings.legalBalls === innings.currentOver * BALLS_PER_OVER) {
      innings = startOver(innings, stored.bowler);
    }
    const replayed = applyOutcome(innings, seq, outcomeOf(stored));
    if (!sameFacts(replayed.ball, stored)) {
      throw new Error(`Stored ball ${stored.seq} does not follow from the balls before it`);
    }
    const next = afterBall(cycle, replayed.state);
    if (next.result !== null) throw new Error(`Ball ${seq} ended the match, but it has no result`);
    state = next.state;
  });
  return state;
}

function outcomeOf({ dismissal, extrasType, extras, batterRuns }: StoredFacts): Outcome {
  if (dismissal) return { type: 'wicket', ...dismissal };
  if (extrasType === 'bye' || extrasType === 'leg_bye') return { type: extrasType, runs: extras };
  if (extrasType) return { type: extrasType };
  return { type: 'runs', runs: batterRuns as 0 | 1 | 2 | 3 | 4 | 6 };
}

function sameFacts(a: StoredFacts, b: StoredFacts): boolean {
  const facts = (ball: StoredFacts) =>
    JSON.stringify([
      ball.seq, ball.innings, ball.over, ball.ball, ball.striker, ball.nonStriker, ball.bowler,
      ball.batterRuns, ball.extras, ball.extrasType, ball.legalBall, ball.freeHit,
      ball.dismissal && [ball.dismissal.kind, ball.dismissal.playerOut, ball.dismissal.fielder],
    ]);
  return facts(a) === facts(b);
}
