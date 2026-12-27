// The player panel's figures against a separate count of the balls.

import { describe, expect, it } from 'vitest';
import type { SimulatedBall } from '../src/server/simulator.js';
import { scorecardOf } from '../src/shared/scorecard.js';
import { SCENARIOS } from '../src/shared/types.js';
import { playerFigures, type PlayerFigures } from '../src/web/player-figures.js';
import { play } from './play-match.js';

const matches = SCENARIOS.flatMap((scenario) => Array.from({ length: 50 }, (_, n) => play(String(n * 4099 + 3), scenario).balls));

const twoDecimals = (value: number) => Number((value + 1e-9).toFixed(2));

/** Everyone who has batted or bowled, counted ball by ball in one pass, without the scorecard. */
function count(balls: readonly SimulatedBall[]): Map<string, PlayerFigures> {
  const all = new Map<string, PlayerFigures>();
  const of = (player: string) => {
    if (!all.has(player)) all.set(player, { batting: null, bowling: null });
    return all.get(player)!;
  };
  const addTo = (list: { over: number; runs: number }[], over: number, runs: number) => {
    if (list.at(-1)?.over !== over) list.push({ over, runs: 0 });
    list.at(-1)!.runs += runs;
  };
  /** For each over: how many legal balls, and whether it cost the bowler anything. */
  const overs = new Map<string, { bowler: string; legal: number; clean: boolean }>();
  const legal = new Map<string, number>();

  for (const ball of balls) {
    const { innings, over, striker, nonStriker, bowler, batterRuns, dismissal } = ball;
    for (const player of [striker, nonStriker]) {
      of(player).batting ??= {
        player, innings, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: null, howOut: null, dots: 0, byOver: [],
      };
    }
    const bat = of(striker).batting!;
    const bowl = (of(bowler).bowling ??= {
      player: bowler, innings, overs: '', maidens: 0, runs: 0, wickets: 0, economy: null, dots: 0, wides: 0, noBalls: 0, byOver: [],
    });
    let against = batterRuns;
    switch (ball.extrasType) {
      case 'wide': bowl.wides++; against += ball.extras; break;
      case 'no_ball': bowl.noBalls++; against += ball.extras; break;
    }
    if (ball.extrasType !== 'wide') {
      bat.balls++;
      bat.runs += batterRuns;
      if (batterRuns === 0) bat.dots++;
      if (batterRuns === 4) bat.fours++;
      if (batterRuns === 6) bat.sixes++;
      addTo(bat.byOver, over, batterRuns);
      bat.strikeRate = twoDecimals((bat.runs / bat.balls) * 100);
    }
    bowl.runs += against;
    addTo(bowl.byOver, over, against);
    const key = `${innings}.${over}`;
    const current = overs.get(key) ?? { bowler, legal: 0, clean: true };
    if (against > 0) current.clean = false;
    if (ball.extrasType !== 'wide' && ball.extrasType !== 'no_ball') {
      current.legal++;
      legal.set(bowler, (legal.get(bowler) ?? 0) + 1);
      if (against === 0) bowl.dots++;
    }
    overs.set(key, current);
    if (dismissal) {
      const { kind, playerOut, fielder } = dismissal;
      if (kind !== 'run_out') bowl.wickets++;
      of(playerOut).batting!.howOut = {
        bowled: `b ${bowler}`, lbw: `lbw b ${bowler}`, stumped: `st ${fielder} b ${bowler}`, run_out: `run out (${fielder})`,
        caught: fielder === bowler ? `c and b ${bowler}` : `c ${fielder} b ${bowler}`,
      }[kind];
    }
  }
  for (const { bowler, legal: bowled, clean } of overs.values()) if (bowled === 6 && clean) of(bowler).bowling!.maidens++;
  for (const { bowling } of all.values()) {
    if (!bowling) continue;
    const bowled = legal.get(bowling.player) ?? 0;
    bowling.overs = `${Math.floor(bowled / 6)}.${bowled % 6}`;
    bowling.economy = bowled === 0 ? null : twoDecimals((bowling.runs / bowled) * 6);
  }
  return all;
}

describe('200 simulated matches', () => {
  it('agrees with a separate count for every player, at the end and part of the way through', () => {
    expect(matches).toHaveLength(200);
    let players = 0;
    for (const [index, balls] of matches.entries()) {
      for (const end of [balls.length, 1 + ((index * 37) % (balls.length - 1))]) {
        const played = balls.slice(0, end);
        for (const [player, wanted] of count(played)) {
          expect(playerFigures(played, player), `${player}, match ${index}, ball ${end}`).toEqual(wanted);
          players++;
        }
      }
    }
    expect(players).toBeGreaterThan(5000);
  }, 60_000);

  it('adds up to the scorecard', () => {
    for (const balls of matches) {
      for (const { batting, bowling } of scorecardOf(balls)) {
        for (const line of batting) {
          const figures = playerFigures(balls, line.player).batting!;
          expect(figures).toMatchObject(line);
          expect(figures.byOver.reduce((total, { runs }) => total + runs, 0)).toBe(line.runs);
        }
        for (const line of bowling) {
          const figures = playerFigures(balls, line.player).bowling!;
          expect(figures).toMatchObject(line);
          expect(figures.byOver.reduce((total, { runs }) => total + runs, 0)).toBe(line.runs);
        }
      }
    }
  }, 60_000);

  it('includes everything that is hard to count', () => {
    const all = matches.flatMap((balls) => [...count(balls).values()]);
    expect(all.some(({ batting, bowling }) => batting && bowling)).toBe(true);
    // Run out without facing, and out first ball.
    expect(all.some(({ batting }) => batting?.balls === 0 && batting.howOut?.startsWith('run out'))).toBe(true);
    expect(all.some(({ batting }) => batting?.balls === 1 && batting.runs === 0 && batting.howOut)).toBe(true);
    expect(all.some(({ bowling }) => bowling && bowling.maidens > 0)).toBe(true);
    for (const type of ['wide', 'no_ball', 'bye', 'leg_bye']) expect(matches.flat().some((ball) => ball.extrasType === type)).toBe(true);
  });
});

it('counts dot balls by hand', () => {
  const base = {
    innings: 1, over: 1, runs: 0, batterRuns: 0, extras: 0, extrasType: null, legalBall: true, wicket: false, dismissal: null,
    battingTeam: 'Kites', striker: 'Ann', nonStriker: 'Bo', bowler: 'Cy',
  } as const;
  const extra = (extrasType: 'wide' | 'no_ball' | 'leg_bye') => ({ ...base, extrasType, extras: 1, runs: 1, legalBall: extrasType === 'leg_bye' });
  const balls = [base, extra('wide'), extra('no_ball'), extra('leg_bye'), { ...base, batterRuns: 2, runs: 2 }];
  // Ann faces all but the wide. A leg-bye is a dot for both, and a no-ball only for the batter.
  expect(playerFigures(balls, 'Ann')).toMatchObject({ batting: { balls: 4, dots: 3, runs: 2, byOver: [{ over: 1, runs: 2 }] }, bowling: null });
  expect(playerFigures(balls, 'Cy')).toMatchObject({ batting: null, bowling: { overs: '0.3', dots: 2, wides: 1, noBalls: 1, runs: 4 } });
  expect(playerFigures(balls, 'Bo').batting).toMatchObject({ balls: 0, dots: 0, strikeRate: null, byOver: [] });
  expect(playerFigures(balls, 'Di')).toEqual({ batting: null, bowling: null });
  expect(playerFigures([], 'Ann')).toEqual({ batting: null, bowling: null });
});
