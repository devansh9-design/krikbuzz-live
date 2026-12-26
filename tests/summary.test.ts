// The match summary against a separate count of the balls, and against the simulator's own state.

import { describe, expect, it } from 'vitest';
import { SCENARIOS } from '../src/shared/types.js';
import type { SimulatedBall } from '../src/server/simulator.js';
import { summaryOf } from '../src/web/summary-of.js';
import { play } from './play-match.js';

type Balls = readonly SimulatedBall[];
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const runsIn = (balls: Balls) => sum(balls.map((ball) => ball.runs));
const legalIn = (balls: Balls) => balls.filter((ball) => ball.legalBall).length;
const wicketsIn = (balls: Balls) => balls.filter((ball) => ball.wicket).length;
const twoDecimals = (value: number) => Number((value + 1e-9).toFixed(2));

const matches = SCENARIOS.flatMap((scenario) => Array.from({ length: 50 }, (_, n) => play(String(n * 6101 + 7), scenario)));

function figures(own: Balls, player: string) {
  const faced = own.filter((ball) => ball.striker === player && ball.extrasType !== 'wide');
  const runs = sum(faced.map((ball) => ball.batterRuns));
  return {
    player, runs, balls: faced.length,
    fours: faced.filter((ball) => ball.batterRuns === 4).length,
    sixes: faced.filter((ball) => ball.batterRuns === 6).length,
    strikeRate: faced.length === 0 ? null : twoDecimals((runs / faced.length) * 100),
  };
}

function bowlerFigures(own: Balls, player: string) {
  const bowled = own.filter((ball) => ball.bowler === player);
  const runs = sum(bowled.map((ball) => ball.batterRuns)) + bowled.filter((ball) => !ball.legalBall).length;
  const overs = [...new Set(bowled.map((ball) => ball.over))].map((over) => bowled.filter((ball) => ball.over === over));
  const legal = legalIn(bowled);
  return {
    player, runs,
    overs: `${Math.floor(legal / 6)}.${legal % 6}`,
    maidens: overs.filter((over) => over.length === 6 && over.every((ball) => ball.legalBall && ball.batterRuns === 0)).length,
    wickets: bowled.filter((ball) => ball.wicket && ball.dismissal!.kind !== 'run_out').length,
    economy: legal === 0 ? null : twoDecimals((runs / legal) * 6),
  };
}

/** Counted afresh from the balls and the simulator's state after them, which is null after the match. */
function expected(played: Balls, next: { striker: string; nonStriker: string } | null, innings: 1 | 2) {
  const own = played.filter((ball) => ball.innings === innings);
  const target = innings === 2 ? runsIn(played.filter((ball) => ball.innings === 1)) + 1 : null;
  const need = (target ?? 0) - runsIn(own);
  const left = 120 - legalIn(own);
  const chase = target === null || !next ? null : { runs: need, balls: left, requiredRate: twoDecimals((need * 6) / left) };
  if (own.length === 0) {
    return { batters: [], bowlers: [], partnership: null, lastWicket: null, lastFive: null, recent: [], chase };
  }

  const last = own.at(-1)!;
  const order = [...new Set(own.flatMap((ball) => [ball.striker, ball.nonStriker]))];
  const pair = next
    ? [next.striker, next.nonStriker]
    : [last.striker, last.nonStriker].filter((player) => player !== last.dismissal?.playerOut);
  const batters = pair
    .map((player) => ({ player, place: order.includes(player) ? order.indexOf(player) : 99 }))
    .sort((a, b) => a.place - b.place)
    .map(({ player, place }) => ({
      line: place === 99 ? null : { ...figures(own, player), howOut: null },
      facesNext: player === next?.striker,
    }));

  const wicketAt = own.map((ball) => ball.wicket).lastIndexOf(true);
  const since = own.slice(wicketAt + 1);
  const out = own[wicketAt];
  const until = own.slice(0, wicketAt + 1);
  const { kind, playerOut, fielder } = out?.dismissal ?? {};
  const how = {
    bowled: `b ${out?.bowler}`, lbw: `lbw b ${out?.bowler}`, stumped: `st ${fielder} b ${out?.bowler}`, run_out: `run out (${fielder})`,
    caught: fielder === out?.bowler ? `c and b ${fielder}` : `c ${fielder} b ${out?.bowler}`,
  };
  const outLine = out && figures(own, playerOut!);

  // Drops balls from the front, and stops as soon as 30 legal ones are left.
  let window = own;
  while (legalIn(window) > 30) window = window.slice(1);

  const overs = [...new Set(own.slice(-12).map((ball) => ball.over))];
  const previous = own.find((ball) => ball.over === last.over - 1);
  return {
    batters,
    bowlers: [last, ...(previous ? [previous] : [])].map((ball) => bowlerFigures(own, ball.bowler)),
    partnership: pair.length === 2 ? { runs: runsIn(since), balls: legalIn(since) } : null,
    lastWicket: outLine
      ? {
          wicket: wicketsIn(own), score: runsIn(until), player: playerOut, howOut: how[kind!], runs: outLine.runs, balls: outLine.balls,
          overs: `${Math.floor(legalIn(until) / 6)}.${legalIn(until) % 6}`,
        }
      : null,
    lastFive: legalIn(own) < 30 ? null : { runs: runsIn(window), wickets: wicketsIn(window) },
    recent: overs.map((over) => own.slice(-12).filter((ball) => ball.over === over)),
    chase,
  };
}

describe('200 simulated matches', () => {
  it('agrees with a separate count after every ball', () => {
    expect(matches).toHaveLength(200);
    for (const { balls, states } of matches) {
      expect(summaryOf([])).toBeNull();
      for (let end = 1; end <= balls.length; end++) {
        const played = balls.slice(0, end);
        // The state before the next ball: who faces it, by the simulator's own account.
        const next = states[end]?.innings ?? null;
        const innings = next?.innings ?? 2;
        const actual = summaryOf(played);
        // Comparing strings first is many times faster than toEqual, which explains a difference.
        const wanted = expected(played, next, innings);
        if (canonical(actual) !== canonical(wanted)) expect(actual, `ball ${end}`).toEqual(wanted);
      }
    }
  }, 120_000);

  it('includes everything that is hard to count', () => {
    const balls = matches.flatMap((match) => match.balls);
    for (const type of ['wide', 'no_ball', 'bye', 'leg_bye']) expect(balls.some((ball) => ball.extrasType === type)).toBe(true);
    const runOuts = balls.filter((ball) => ball.dismissal?.kind === 'run_out');
    for (const end of ['striker', 'nonStriker'] as const) {
      expect(runOuts.some((ball) => ball.dismissal!.playerOut === ball[end])).toBe(true);
      // On the last ball of an over too, when the ends also change.
      expect(runOuts.some((ball) => ball.dismissal!.playerOut === ball[end] && ball.ball === 6)).toBe(true);
    }
    const lasts = matches.map((match) => match.balls.at(-1)!);
    expect(matches.filter(({ result }) => result === 'Match tied').length).toBeGreaterThanOrEqual(50);
    expect(lasts.some((ball) => ball.wicket)).toBe(true);
    expect(lasts.some((ball) => ball.over === 20 && ball.ball === 6)).toBe(true);
    const overs = matches.flatMap((match) =>
      ([1, 2] as const).flatMap((innings) =>
        Array.from({ length: 20 }, (_, n) => match.balls.filter((ball) => ball.innings === innings && ball.over === n + 1))));
    const maidens = overs.filter((over) => over.length === 6 && over.every((ball) => ball.legalBall && ball.batterRuns === 0));
    expect(maidens.length).toBeGreaterThan(0);
    expect(maidens.some((over) => over.some((ball) => ball.extras > 0))).toBe(true);
  });
});

/** JSON with sorted keys. */
const canonical = (value: unknown): string =>
  JSON.stringify(value, (_key, each: unknown) =>
    each && typeof each === 'object' && !Array.isArray(each)
      ? Object.fromEntries(Object.entries(each).sort(([a], [b]) => (a < b ? -1 : 1)))
      : each);

describe('by hand', () => {
  const base: SimulatedBall = {
    type: 'ball', seq: 1, innings: 1, over: 1, ball: 1, runs: 0, batterRuns: 0, extras: 0, extrasType: null, legalBall: true,
    freeHit: false, wicket: false, dismissal: null, battingTeam: 'Kites', striker: 'Ann', nonStriker: 'Bo', bowler: 'Cy',
    description: '', commentary: null, commentarySource: null, result: null,
  };
  const over = (change: Partial<SimulatedBall>[] = [], shared: Partial<SimulatedBall> = {}) =>
    Array.from({ length: 6 }, (_, n) => ({ ...base, ball: n + 1, ...shared, ...change[n] }));
  const bye = { runs: 1, extras: 1, extrasType: 'bye' } as const;
  const wide = { ...base, runs: 1, extras: 1, extrasType: 'wide', legalBall: false } as const;
  const maidens = (balls: SimulatedBall[]) => summaryOf(balls)!.bowlers[0]!.maidens;

  it('counts a maiden with byes or leg-byes, but not with a wide, a no-ball or five balls', () => {
    expect(maidens(over())).toBe(1);
    expect(maidens(over([bye, { ...bye, extrasType: 'leg_bye' }]))).toBe(1);
    expect(maidens([wide, ...over()])).toBe(0);
    expect(maidens([{ ...wide, extrasType: 'no_ball' }, ...over()])).toBe(0);
    expect(maidens(over([{ runs: 1, batterRuns: 1 }]))).toBe(0);
    expect(maidens(over().slice(0, 5))).toBe(0);
  });

  it('marks who faces next after each kind of run-out, also at the end of an over', () => {
    const after = (playerOut: string, ball: number) =>
      summaryOf([{ ...base, ball, wicket: true, dismissal: { kind: 'run_out', playerOut, fielder: 'Di' } }])!
        .batters.map(({ line, facesNext }) => `${line?.player ?? 'new'}${facesNext ? '*' : ''}`);
    expect(after('Ann', 1)).toEqual(['Bo', 'new*']);
    expect(after('Bo', 1)).toEqual(['Ann*', 'new']);
    expect(after('Ann', 6)).toEqual(['Bo*', 'new']);
    expect(after('Bo', 6)).toEqual(['Ann', 'new*']);
  });

  it('counts a wide that opened the last five overs', () => {
    const balls = [1, 2, 3, 4, 5, 6].flatMap((n) => [...(n <= 2 ? [{ ...wide, over: n }] : []), ...over([], { over: n })]);
    expect(summaryOf(balls.slice(0, 31))!.lastFive).toBeNull();
    // Overs 1 to 5, then 2 to 6.
    expect(summaryOf(balls.slice(0, 32))!.lastFive).toEqual({ runs: 2, wickets: 0 });
    expect(summaryOf(balls)!.lastFive).toEqual({ runs: 1, wickets: 0 });
  });
});
