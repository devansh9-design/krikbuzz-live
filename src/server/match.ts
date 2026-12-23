import { BALLS_PER_OVER, isInningsOver } from '../shared/rules.js';
import type { Match, NextBallResponse } from '../shared/types.js';
import { newInnings, simulateDelivery, type InningsState } from './simulator.js';
import { GRANITE_FOXES, HARBOUR_KITES } from './squads.js';

const MATCH_ID = 'demo';
const VENUE = 'Saltmarsh Oval';
const FIRST_SEQ = 1;

export function formatOvers(legalBalls: number): string {
  return `${Math.floor(legalBalls / BALLS_PER_OVER)}.${legalBalls % BALLS_PER_OVER}`;
}

export function runRate(score: number, legalBalls: number): number {
  if (legalBalls === 0) return 0;
  return Math.round((score * BALLS_PER_OVER * 100) / legalBalls) / 100;
}

export interface LiveMatch {
  current(): Match;
  /** Returns null once the innings is over. */
  nextBall(): NextBallResponse | null;
}

/** Holds the match in memory. The seed stays inside this function. */
export function createLiveMatch(seed: string): LiveMatch {
  let state: InningsState = newInnings(HARBOUR_KITES, GRANITE_FOXES);
  let lastSeq = FIRST_SEQ - 1;

  const current = (): Match => ({
    id: MATCH_ID,
    team1: HARBOUR_KITES.team,
    team2: GRANITE_FOXES.team,
    status: 'live',
    venue: VENUE,
    currentInnings: 1,
    currentOver: state.currentOver,
    score: state.score,
    wickets: state.wickets,
    legalBalls: state.legalBalls,
    runRate: runRate(state.score, state.legalBalls),
    target: null,
    battingTeam: state.batting.team,
    mode: 'simulation',
    lastSeq,
    matchStartSeq: FIRST_SEQ,
    lastResult: null,
    overs: formatOvers(state.legalBalls),
  });

  return {
    current,
    nextBall() {
      if (isInningsOver(state)) return null;
      const delivery = simulateDelivery(seed, lastSeq + 1, state);
      state = delivery.state;
      lastSeq = delivery.ball.seq;
      return {
        ball: { ...delivery.ball, emittedAt: new Date().toISOString() },
        match: current(),
      };
    },
  };
}
