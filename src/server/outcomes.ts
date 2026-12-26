// Chooses what happens on each delivery. Pure: everything comes from the seed, the position in
// the match and the state. The rules themselves are in simulator.ts.

import { BALLS_PER_OVER, MAX_WICKETS, OVERS_PER_INNINGS } from '../shared/rules.js';
import type { ExtrasType, Scenario } from '../shared/types.js';
import { CALIBRATION } from './calibration.js';
import { adjust, phaseOf, requiredRate, wicketsInHand, type OutcomeName } from './probabilities.js';
import { battingOf, bowlingOf } from './profiles.js';
import { pickOne, pickWeighted, randomFor, type Random } from './random.js';
import type { InningsState, Outcome } from './simulator.js';

export interface Situation {
  seed: string;
  /** 1 for the match's first delivery. */
  position: number;
  state: InningsState;
  random: Random;
}

export function chooseOutcome(scenario: Scenario, situation: Situation): Outcome {
  switch (scenario) {
    case 'standard':
      return drawOutcome(situation);
    case 'extras':
      return withExtras(situation);
    case 'all_out':
      return bowledOut(situation);
    case 'tie':
      return towardsTie(situation);
  }
}

const EXTRAS: readonly ExtrasType[] = ['wide', 'no_ball', 'bye', 'leg_bye'];
const MORE_EXTRAS = { wide: 4, no_ball: 6, bye: 8, leg_bye: 5 };
/** No innings can end sooner, unless a chase reaches its target. */
const SHORTEST_FIRST_INNINGS = MAX_WICKETS;

/** Each type is certain once in the first ten deliveries, and likelier than usual after that. */
function withExtras(situation: Situation): Outcome {
  const { seed, position, random } = situation;
  if (position <= SHORTEST_FIRST_INNINGS) {
    const choose = randomFor(seed, 'extras');
    const free = Array.from({ length: SHORTEST_FIRST_INNINGS }, (_, index) => index + 1);
    for (const type of EXTRAS) {
      const place = pickOne(choose, free);
      free.splice(free.indexOf(place), 1);
      if (place === position) return extra(type, random);
    }
  }
  return drawOutcome(situation, MORE_EXTRAS);
}

/** The side batting first loses all ten wickets, by force only if it is running out of balls. */
function bowledOut(situation: Situation): Outcome {
  const { state, random } = situation;
  if (state.innings === 2) return drawOutcome(situation);
  if (MAX_WICKETS - state.wickets >= ballsLeft(state)) {
    // A run-out is the only wicket that counts on a free hit.
    return drawWicket(state, random, state.freeHit ? 'run_out' : undefined);
  }
  return drawOutcome(situation, { wicket: 3 });
}

/** Far above a normal total, but low enough to be matched off 120 balls. */
const HIGHEST_TIED_SCORE = 300;
/** How far the chase may stray from an even pace, so that the scores aren't level too early. */
const PACE_MARGIN = 12;
const MAX_DRAWS = 100;
const RUNS_OFF_THE_BAT = [0, 1, 2, 3, 4, 6] as const;

/** Draws as usual, but again whenever the outcome would make a tie impossible or unlikely. */
function towardsTie(situation: Situation): Outcome {
  const { state } = situation;
  const { target } = state;
  if (target === null) {
    return drawUntil(situation, (outcome) => state.score + runsOf(outcome) <= HIGHEST_TIED_SCORE);
  }
  const perBall = (target - 1) / (OVERS_PER_INNINGS * BALLS_PER_OVER);
  return drawUntil(situation, (outcome) => {
    if (!canStillTie(state, target, outcome)) return false;
    const { needed, balls } = after(state, target, outcome);
    return Math.abs(needed - perBall * balls) <= PACE_MARGIN;
  });

  function drawUntil(from: Situation, isAllowed: (outcome: Outcome) => boolean): Outcome {
    for (let n = 0; n < MAX_DRAWS; n++) {
      const outcome = drawOutcome(from);
      if (isAllowed(outcome)) return outcome;
    }
    // Before the chase, a dot ball always fits. In it, some number of runs always does.
    const runs = target === null ? 0 : RUNS_OFF_THE_BAT.find((n) => canStillTie(state, target, { type: 'runs', runs: n }));
    if (runs === undefined) throw new Error('A tie is no longer possible');
    return { type: 'runs', runs };
  }
}

function after(state: InningsState, target: number, outcome: Outcome) {
  const isLegal = outcome.type !== 'wide' && outcome.type !== 'no_ball';
  return {
    needed: target - 1 - state.score - runsOf(outcome),
    balls: ballsLeft(state) - (isLegal ? 1 : 0),
  };
}

/** Whether the chase could still end level after this outcome. */
function canStillTie(state: InningsState, target: number, outcome: Outcome): boolean {
  const { needed, balls } = after(state, target, outcome);
  if (outcome.type === 'wicket' && state.wickets === MAX_WICKETS - 1) return needed === 0;
  // With only 0, 1, 2, 3, 4 and 6 to choose from, one run short of all sixes can't be made.
  return needed >= 0 && needed <= 6 * balls && (balls === 0 || needed !== 6 * balls - 1);
}

const ballsLeft = (state: InningsState) => OVERS_PER_INNINGS * BALLS_PER_OVER - state.legalBalls;

function runsOf(outcome: Outcome): number {
  if (outcome.type === 'wicket') return 0;
  return outcome.type === 'wide' || outcome.type === 'no_ball' ? 1 : outcome.runs;
}

/** `likelier` multiplies the usual chance of some outcomes. */
function drawOutcome(
  { state, random }: Situation,
  likelier: Partial<Record<OutcomeName, number>> = {},
): Outcome {
  const phase = phaseOf(state.currentOver);
  const weights = adjust(CALIBRATION.outcomes[phase], [
    battingOf(state.striker),
    bowlingOf(state.bowler!),
    CALIBRATION.wicketsInHand[wicketsInHand(phase, state.wickets)],
    CALIBRATION.requiredRate[requiredRate(state.target, state.score, ballsLeft(state))],
  ]);
  for (const name of Object.keys(likelier) as OutcomeName[]) weights[name] *= likelier[name]!;
  const name = pickWeighted(random, weights);
  switch (name) {
    case 'wide':
    case 'no_ball':
    case 'bye':
    case 'leg_bye':
      return extra(name, random);
    case 'wicket':
      return drawWicket(state, random);
    default:
      return { type: 'runs', runs: Number(name) as 0 | 1 | 2 | 3 | 4 | 6 };
  }
}

function extra(type: ExtrasType, random: Random): Outcome {
  if (type === 'wide' || type === 'no_ball') return { type };
  return { type, runs: Number(pickWeighted(random, CALIBRATION.byeRuns)) };
}

function drawWicket(
  state: InningsState,
  random: Random,
  kind = pickWeighted(random, CALIBRATION.dismissals),
): Outcome {
  const fielders = state.bowling.players.map((player) => player.name);
  let fielder: string | null = null;
  if (kind === 'stumped') fielder = state.bowling.wicketKeeper;
  if (kind === 'caught' || kind === 'run_out') fielder = pickOne(random, fielders);
  const playerOut =
    kind === 'run_out' ? pickOne(random, [state.striker, state.nonStriker]) : state.striker;
  return { type: 'wicket', kind, playerOut, fielder };
}
