// Pure functions: no clock, network or Math.random. Rules: SPEC 3.7 and 3.9.

import {
  BALLS_PER_OVER,
  MAX_OVERS_PER_BOWLER,
  MAX_WICKETS,
  OVERS_PER_INNINGS,
} from '../shared/rules.js';
import type { Ball, Dismissal, DismissalKind, ExtrasType } from '../shared/types.js';
import {
  phaseOf,
  PLACEHOLDER_BYE_RUNS,
  PLACEHOLDER_DISMISSALS,
  PLACEHOLDER_OUTCOMES,
} from './probabilities.js';
import { pickOne, pickWeighted, randomFor, type Random } from './random.js';
import type { Squad } from './squads.js';

export interface InningsState {
  innings: 1 | 2;
  /** First-innings total plus 1; null in the first innings. */
  target: number | null;
  batting: Squad;
  bowling: Squad;
  score: number;
  wickets: number;
  legalBalls: number;
  /** The last over that has started; 0 before the first ball. */
  currentOver: number;
  striker: string;
  nonStriker: string;
  /** Index in the batting order of the next player to come in. */
  nextBatter: number;
  /** Bowler of the current over, or of the last one until the next over starts. */
  bowler: string | null;
  /** Overs started by each bowler. */
  oversByBowler: Record<string, number>;
  /** True when the next delivery is a free hit. */
  freeHit: boolean;
}

export type Outcome =
  | { type: 'runs'; runs: 0 | 1 | 2 | 3 | 4 | 6 }
  | { type: 'wide' }
  | { type: 'no_ball' }
  | { type: 'bye' | 'leg_bye'; runs: number }
  | { type: 'wicket'; kind: DismissalKind; playerOut: string; fielder: string | null };

/** The server adds emittedAt, because the simulator has no clock. */
export type SimulatedBall = Omit<Ball, 'emittedAt'>;

export interface Delivery {
  ball: SimulatedBall;
  state: InningsState;
}

/** With a target, this is the second innings. */
export function newInnings(
  batting: Squad,
  bowling: Squad,
  target: number | null = null,
): InningsState {
  return {
    innings: target === null ? 1 : 2,
    target,
    batting,
    bowling,
    score: 0,
    wickets: 0,
    legalBalls: 0,
    currentOver: 0,
    striker: batting.players[0]!.name,
    nonStriker: batting.players[1]!.name,
    nextBatter: 2,
    bowler: null,
    oversByBowler: {},
    freeHit: false,
  };
}

export function isInningsOver(state: InningsState): boolean {
  return (
    state.wickets >= MAX_WICKETS ||
    state.legalBalls >= OVERS_PER_INNINGS * BALLS_PER_OVER ||
    (state.target !== null && state.score >= state.target)
  );
}

/** `position` counts the deliveries of the match from 1, across both innings. */
export function simulateDelivery(
  seed: string,
  position: number,
  seq: number,
  state: InningsState,
): Delivery {
  if (isInningsOver(state)) throw new Error('The innings is over');
  const random = randomFor(seed, position);
  const ready = startOverIfNeeded(state, random);
  return applyOutcome(ready, seq, drawOutcome(ready, random));
}

function startOverIfNeeded(state: InningsState, random: Random): InningsState {
  const over = Math.floor(state.legalBalls / BALLS_PER_OVER) + 1;
  if (over === state.currentOver) return state;
  return startOver(state, pickOne(random, availableBowlers(state)));
}

export function startOver(state: InningsState, bowler: string): InningsState {
  return {
    ...state,
    currentOver: state.currentOver + 1,
    bowler,
    oversByBowler: {
      ...state.oversByBowler,
      [bowler]: (state.oversByBowler[bowler] ?? 0) + 1,
    },
  };
}

/** Bowlers who may bowl the next over without making a later over impossible to fill. */
export function availableBowlers(state: InningsState): string[] {
  const names = state.bowling.players.filter((player) => player.bowls).map((player) => player.name);
  const oversLeft = (name: string) => MAX_OVERS_PER_BOWLER - (state.oversByBowler[name] ?? 0);
  const oversAfterThis = OVERS_PER_INNINGS - state.currentOver - 1;

  return names.filter((candidate) => {
    if (candidate === state.bowler || oversLeft(candidate) === 0) return false;
    // With no two overs in a row, anyone can bowl at most every other remaining over,
    // and the candidate can't bowl the first of them.
    const capacity = names.reduce((sum, name) => {
      const most =
        name === candidate
          ? Math.min(oversLeft(name) - 1, Math.floor(oversAfterThis / 2))
          : Math.min(oversLeft(name), Math.ceil(oversAfterThis / 2));
      return sum + most;
    }, 0);
    return capacity >= oversAfterThis;
  });
}

function drawOutcome(state: InningsState, random: Random): Outcome {
  const name = pickWeighted(random, PLACEHOLDER_OUTCOMES[phaseOf(state.currentOver)]);
  switch (name) {
    case 'wide':
    case 'no_ball':
      return { type: name };
    case 'bye':
    case 'leg_bye':
      return { type: name, runs: Number(pickWeighted(random, PLACEHOLDER_BYE_RUNS)) };
    case 'wicket':
      return drawWicket(state, random);
    default:
      return { type: 'runs', runs: Number(name) as 0 | 1 | 2 | 3 | 4 | 6 };
  }
}

function drawWicket(state: InningsState, random: Random): Outcome {
  const kind = pickWeighted(random, PLACEHOLDER_DISMISSALS);
  const fielders = state.bowling.players.map((player) => player.name);
  let fielder: string | null = null;
  if (kind === 'stumped') fielder = state.bowling.wicketKeeper;
  if (kind === 'caught' || kind === 'run_out') fielder = pickOne(random, fielders);
  const playerOut =
    kind === 'run_out' ? pickOne(random, [state.striker, state.nonStriker]) : state.striker;
  return { type: 'wicket', kind, playerOut, fielder };
}

/** Applies the T20 rules to one outcome. The over must already have a bowler. */
export function applyOutcome(state: InningsState, seq: number, outcome: Outcome): Delivery {
  const { striker, nonStriker, bowler, freeHit } = state;
  if (bowler === null) throw new Error('The over has no bowler');

  let batterRuns = 0;
  let extras = 0;
  let extrasType: ExtrasType | null = null;
  let dismissal: Dismissal | null = null;

  if (outcome.type === 'runs') {
    batterRuns = outcome.runs;
  } else if (outcome.type === 'wicket') {
    // On a free hit only a run-out counts; any other dismissal becomes a ball with no run.
    if (!freeHit || outcome.kind === 'run_out') {
      dismissal = { kind: outcome.kind, playerOut: outcome.playerOut, fielder: outcome.fielder };
    }
  } else {
    extrasType = outcome.type;
    extras = outcome.type === 'bye' || outcome.type === 'leg_bye' ? outcome.runs : 1;
  }

  const legalBall = extrasType !== 'wide' && extrasType !== 'no_ball';
  const runs = batterRuns + extras;
  const wickets = state.wickets + (dismissal ? 1 : 0);
  const legalBalls = state.legalBalls + (legalBall ? 1 : 0);

  let nextStriker = striker;
  let nextNonStriker = nonStriker;
  let nextBatter = state.nextBatter;
  // After the tenth wicket nobody is left to come in, so the last pair stays as it was.
  if (dismissal && wickets < MAX_WICKETS) {
    const newBatter = state.batting.players[nextBatter]!.name;
    nextBatter += 1;
    if (dismissal.playerOut === striker) nextStriker = newBatter;
    else nextNonStriker = newBatter;
  }

  // The one-run penalty for a wide or no-ball isn't run, so it doesn't change the strike.
  const ranOdd = legalBall && runs % 2 === 1;
  const overEnded = legalBall && legalBalls % BALLS_PER_OVER === 0;
  if (ranOdd !== overEnded) [nextStriker, nextNonStriker] = [nextNonStriker, nextStriker];

  const facts = { striker, bowler, batterRuns, extras, extrasType, freeHit, dismissal };
  return {
    ball: {
      type: 'ball',
      seq,
      innings: state.innings,
      over: Math.floor(state.legalBalls / BALLS_PER_OVER) + 1,
      ball: (state.legalBalls % BALLS_PER_OVER) + 1,
      runs,
      batterRuns,
      extras,
      extrasType,
      legalBall,
      freeHit,
      wicket: dismissal !== null,
      dismissal,
      battingTeam: state.batting.team,
      striker,
      nonStriker,
      bowler,
      description: describe(facts),
      commentary: null,
      commentarySource: null,
      result: null,
    },
    state: {
      ...state,
      score: state.score + runs,
      wickets,
      legalBalls,
      striker: nextStriker,
      nonStriker: nextNonStriker,
      nextBatter,
      freeHit: extrasType === 'no_ball' || (freeHit && extrasType === 'wide'),
    },
  };
}

type Facts = Pick<
  Ball,
  'striker' | 'bowler' | 'batterRuns' | 'extras' | 'extrasType' | 'freeHit' | 'dismissal'
>;

const WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six'];
const count = (n: number, noun: string) => `${WORDS[n] ?? n} ${noun}${n === 1 || n === 0 ? '' : 's'}`;

export function describe(facts: Facts): string {
  const freeHit = facts.freeHit ? 'free hit, ' : '';
  return `${facts.bowler} to ${facts.striker}, ${freeHit}${describeResult(facts)}`;
}

function describeResult({ batterRuns, extras, extrasType, dismissal, bowler }: Facts): string {
  if (dismissal) {
    const { kind, playerOut, fielder } = dismissal;
    switch (kind) {
      case 'bowled':
        return 'out, bowled';
      case 'lbw':
        return 'out, lbw';
      case 'caught':
        return fielder === bowler ? 'out, caught and bowled' : `out, caught by ${fielder}`;
      case 'stumped':
        return `out, stumped by ${fielder}`;
      case 'run_out':
        return `${playerOut} run out by ${fielder}`;
    }
  }
  switch (extrasType) {
    case 'wide':
      return 'wide, one run';
    case 'no_ball':
      return 'no-ball, one run';
    case 'bye':
      return count(extras, 'bye');
    case 'leg_bye':
      return count(extras, 'leg-bye');
    case null:
      return count(batterRuns, 'run');
  }
}
