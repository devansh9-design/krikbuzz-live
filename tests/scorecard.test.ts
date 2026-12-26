import { describe, expect, it } from 'vitest';
import { formatOvers } from '../src/shared/rules.js';
import { scorecardOf, type CardBall, type InningsCard } from '../src/shared/scorecard.js';
import { SCENARIOS } from '../src/shared/types.js';
import { play } from './play-match.js';

const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const twoDecimals = (value: number) => Number((value + 1e-9).toFixed(2));

/**
 * Checks a card against the balls. It asks a separate question of the balls for each figure,
 * instead of adding them up one by one as the card does.
 */
function check(card: InningsCard, balls: readonly CardBall[]): void {
  const runsOf = (type: CardBall['extrasType']) => sum(balls.filter((ball) => ball.extrasType === type).map((ball) => ball.runs));
  const wickets = balls.filter((ball) => ball.wicket);
  const legal = balls.filter((ball) => ball.legalBall).length;

  const players = [...new Set(balls.flatMap((ball) => [ball.striker, ball.nonStriker]))];
  expect(card.batting.map(({ player }) => player)).toEqual(players);
  for (const line of card.batting) {
    const own = balls.filter((ball) => ball.striker === line.player);
    const faced = own.filter((ball) => ball.extrasType !== 'wide').length;
    const runs = sum(own.map((ball) => ball.batterRuns));
    const out = wickets.filter((ball) => ball.dismissal!.playerOut === line.player);
    expect(out.length).toBeLessThanOrEqual(1);
    expect(line).toMatchObject({
      runs,
      balls: faced,
      fours: own.filter((ball) => ball.batterRuns === 4).length,
      sixes: own.filter((ball) => ball.batterRuns === 6).length,
      strikeRate: faced === 0 ? null : twoDecimals((runs / faced) * 100),
    });
    if (!out[0]) expect(line.howOut).toBeNull();
    else if (out[0].dismissal!.kind === 'run_out') expect(line.howOut).toBe(`run out (${out[0].dismissal!.fielder})`);
    else expect(line.howOut!.endsWith(`b ${out[0].bowler}`)).toBe(true);
  }

  expect(card.extras).toEqual({
    total: sum(balls.map((ball) => ball.runs - ball.batterRuns)),
    wides: runsOf('wide'), noBalls: runsOf('no_ball'), byes: runsOf('bye'), legByes: runsOf('leg_bye'),
  });
  expect(card.total).toEqual({
    runs: sum(balls.map((ball) => ball.runs)),
    wickets: wickets.length,
    overs: formatOvers(legal),
    runRate: legal === 0 ? 0 : twoDecimals((sum(balls.map((ball) => ball.runs)) / legal) * 6),
  });
  expect(card.fallOfWickets).toEqual(
    wickets.map((ball, index) => {
      const before = balls.slice(0, balls.indexOf(ball) + 1);
      return {
        wicket: index + 1,
        score: sum(before.map((each) => each.runs)),
        player: ball.dismissal!.playerOut,
        overs: formatOvers(before.filter((each) => each.legalBall).length),
      };
    }),
  );

  expect(card.bowling.map(({ player }) => player)).toEqual([...new Set(balls.map((ball) => ball.bowler))]);
  for (const line of card.bowling) {
    const own = balls.filter((ball) => ball.bowler === line.player);
    const ownLegal = own.filter((ball) => ball.legalBall).length;
    // Off the bat, and the wides and no-balls. Byes and leg-byes aren't the bowler's.
    const runs = sum(own.map((ball) => ball.batterRuns)) + own.filter((ball) => !ball.legalBall).length;
    expect(line).toEqual({
      player: line.player,
      overs: formatOvers(ownLegal),
      maidens: maidensOf(own),
      runs,
      wickets: own.filter((ball) => ball.wicket && ball.dismissal!.kind !== 'run_out').length,
      economy: ownLegal === 0 ? null : twoDecimals((runs / ownLegal) * 6),
    });
  }

  // The two halves of the card agree with each other.
  expect(sum(card.batting.map(({ runs }) => runs)) + card.extras.total).toBe(card.total.runs);
  expect(sum(card.bowling.map(({ runs }) => runs)) + card.extras.byes + card.extras.legByes).toBe(card.total.runs);
}

/** Overs with six legal balls, nothing off the bat, and no wide or no-ball. */
const maidensOf = (own: readonly CardBall[]) =>
  [...new Set(own.map(({ over }) => over))]
    .map((over) => own.filter((ball) => ball.over === over))
    .filter((balls) => balls.length === 6 && balls.every((ball) => ball.legalBall && ball.batterRuns === 0)).length;

function checkMatch(balls: readonly CardBall[]): void {
  const cards = scorecardOf(balls);
  const innings = ([1, 2] as const).filter((each) => balls.some((ball) => ball.innings === each));
  expect(cards.map((card) => card.innings)).toEqual(innings);
  for (const card of cards) check(card, balls.filter((ball) => ball.innings === card.innings));
}

describe('200 simulated matches', () => {
  const matches = SCENARIOS.flatMap((scenario) =>
    Array.from({ length: 50 }, (_, n) => play(String(n * 7919 + 13), scenario)),
  );

  it('agrees with a separate count of the balls', () => {
    expect(matches).toHaveLength(200);
    for (const { balls } of matches) checkMatch(balls);
  });

  it('agrees at every stage of an innings in progress', () => {
    for (const [index, { balls }] of matches.entries()) {
      for (const part of [0.1, 0.35, 0.6, 0.9]) checkMatch(balls.slice(0, Math.floor(balls.length * part) + (index % 7)));
    }
    // Every ball of one match.
    const { balls } = matches[60]!;
    for (let end = 0; end <= balls.length; end++) checkMatch(balls.slice(0, end));
  });

  it('includes everything that is hard to count', () => {
    const balls = matches.flatMap((match) => match.balls);
    for (const type of ['wide', 'no_ball', 'bye', 'leg_bye']) expect(balls.some((ball) => ball.extrasType === type)).toBe(true);
    for (const kind of ['bowled', 'caught', 'lbw', 'run_out', 'stumped']) expect(balls.some((ball) => ball.dismissal?.kind === kind)).toBe(true);
    // The partner of the batter on strike, too.
    expect(balls.some((ball) => ball.dismissal && ball.dismissal.playerOut === ball.nonStriker)).toBe(true);
    expect(matches.filter(({ result }) => result === 'Match tied').length).toBeGreaterThanOrEqual(50);
  });
});

describe('one over, worked out by hand', () => {
  const base: CardBall = {
    innings: 1, over: 1, runs: 0, batterRuns: 0, extras: 0, extrasType: null, legalBall: true, wicket: false,
    dismissal: null, battingTeam: 'Kites', striker: 'Ann', nonStriker: 'Bo', bowler: 'Cy',
  };
  const wide = { runs: 1, extras: 1, extrasType: 'wide', legalBall: false } as const;

  it('gives these figures', () => {
    const [card] = scorecardOf([
      { ...base, ...wide },
      { ...base, runs: 4, batterRuns: 4 },
      { ...base, runs: 1, extras: 1, extrasType: 'no_ball', legalBall: false },
      { ...base, runs: 6, batterRuns: 6 },
      { ...base, runs: 1, extras: 1, extrasType: 'bye' },
      { ...base, striker: 'Bo', nonStriker: 'Ann', wicket: true, dismissal: { kind: 'run_out', playerOut: 'Ann', fielder: 'Di' } },
      { ...base, striker: 'Bo', nonStriker: 'Ed', wicket: true, dismissal: { kind: 'caught', playerOut: 'Bo', fielder: 'Cy' } },
    ]);
    expect(card).toEqual({
      innings: 1,
      battingTeam: 'Kites',
      batting: [
        // Four balls: the no-ball and the bye count, the wide doesn't.
        { player: 'Ann', runs: 10, balls: 4, fours: 1, sixes: 1, strikeRate: 250, howOut: 'run out (Di)' },
        { player: 'Bo', runs: 0, balls: 2, fours: 0, sixes: 0, strikeRate: 0, howOut: 'c and b Cy' },
        { player: 'Ed', runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: null, howOut: null },
      ],
      extras: { total: 3, wides: 1, noBalls: 1, byes: 1, legByes: 0 },
      total: { runs: 13, wickets: 2, overs: '0.5', runRate: 15.6 },
      fallOfWickets: [
        { wicket: 1, score: 13, player: 'Ann', overs: '0.4' },
        { wicket: 2, score: 13, player: 'Bo', overs: '0.5' },
      ],
      bowling: [{ player: 'Cy', overs: '0.5', maidens: 0, runs: 12, wickets: 1, economy: 14.4 }],
    });
  });

  it('has no rates before a ball that counts, and no card before a ball', () => {
    const [card] = scorecardOf([{ ...base, ...wide }]);
    expect(card!.batting[0]!.strikeRate).toBeNull();
    expect(card!.bowling[0]!.economy).toBeNull();
    expect(scorecardOf([])).toEqual([]);
  });
});
