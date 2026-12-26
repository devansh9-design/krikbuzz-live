// The answers of "Ask the match", compared with a separate count made by PostgreSQL. SPEC 3.7.

import { afterAll, beforeEach, expect, it } from 'vitest';
import { answerFrom, readAskMatch, type AskBall, type AskMatch, type MatchQuery } from '../src/server/ask-facts.js';
import { openStore, type MatchStore } from '../src/server/store.js';
import { playersOf } from '../src/server/ask-words.js';
import { GRANITE_FOXES, HARBOUR_KITES } from '../src/server/squads.js';
import type { MatchId, Scenario } from '../src/shared/types.js';
import { bowlNext, newTestPool, range, wipe } from './helpers.js';

const pool = newTestPool();
beforeEach(() => wipe(pool));
afterAll(() => pool.end());

const textOf = (match: AskMatch, query: MatchQuery) => {
  const answer = answerFrom(match, query);
  return answer.refused ? `REFUSED ${answer.reason}` : answer.text;
};
const overs = (legal: number) => `${Math.floor(legal / 6)}.${legal % 6}`;

/** Counts with SQL alone, for one innings or both. */
async function recount(id: MatchId, innings: 1 | 2 | null) {
  const current = `SELECT b.* FROM balls b JOIN matches m ON m.id = b.match_id AND m.cycle_no = b.cycle_no
    WHERE b.match_id = '${id}' ${innings ? `AND b.innings = ${innings}` : ''}`;
  const rows = async (text: string) => (await pool.query(`WITH b AS (${current}) ${text}`)).rows;
  const [total] = await rows(`SELECT coalesce(sum(runs), 0)::integer AS score, count(player_out)::integer AS wickets, (count(*) FILTER (WHERE legal_ball))::integer AS legal FROM b`);
  return {
    total,
    batters: await rows(`SELECT striker AS name, innings, sum(batter_runs)::integer AS runs, (count(*) FILTER (WHERE extras_type IS DISTINCT FROM 'wide'))::integer AS balls FROM b GROUP BY 1, 2`),
    bowlers: await rows(`SELECT bowler AS name, innings, sum(CASE WHEN extras_type IN ('bye', 'leg_bye') THEN 0 ELSE runs END)::integer AS runs,
      (count(*) FILTER (WHERE wicket_kind <> 'run_out'))::integer AS wickets, (count(*) FILTER (WHERE legal_ball))::integer AS legal FROM b GROUP BY 1, 2`),
    overs: await rows(`SELECT over_no, sum(runs)::integer AS runs, count(*) FILTER (WHERE legal_ball)::integer AS legal FROM b GROUP BY 1`),
    out: await rows('SELECT player_out AS name, innings, over_no, bowler, wicket_kind AS kind FROM b WHERE player_out IS NOT NULL ORDER BY seq'),
    present: await rows('SELECT striker AS name FROM b UNION SELECT non_striker FROM b UNION SELECT bowler FROM b'),
  };
}

/** Asks everything there is to ask about the match as it is now. */
async function checkAll(id: MatchId) {
  const match = (await readAskMatch(pool, id))!;
  const { rows: [row] } = await pool.query('SELECT * FROM matches WHERE id = $1', [id]);
  expect(match.asOfSeq).toBe(Number(row.last_seq));
  const current = row.innings as 1 | 2;
  for (const asked of [null, 1, 2] as const) {
    if (asked === 2 && current === 1) {
      for (const query of ['score', 'run_rate', 'top_scorer', 'best_bowler', 'last_wicket'] as const) {
        expect(textOf(match, { query, innings: 2 })).toBe('REFUSED The second innings hasn’t started yet.');
      }
      continue;
    }
    const one = await recount(id, asked ?? current);
    const all = await recount(id, asked);
    const word = { 1: 'first', 2: 'second' }[asked ?? current];

    const { score, wickets, legal } = one.total;
    const scored = textOf(match, { query: 'score', innings: asked });
    expect(scored).toContain(` ${score}/${wickets} `);
    expect(scored).toContain(` ${overs(legal)} overs in the ${word} innings`);
    expect(scored.startsWith(match.teams[(asked ?? current) - 1]!)).toBe(true);
    if (asked === null) expect([score, wickets, legal]).toEqual([row.score, row.wickets, row.legal_balls]);
    expect(textOf(match, { query: 'run_rate', innings: asked })).toContain(` ${(legal ? (score * 6) / legal : 0).toFixed(2)} runs an over in the ${word} innings`);

    const most = Math.max(0, ...all.batters.map((each) => each.runs));
    const top = textOf(match, { query: 'top_scorer', innings: asked });
    if (most === 0) expect(top).toMatch(/^REFUSED Nobody/);
    else {
      expect(top).toMatch(new RegExp(` ${most} runs?\\b`));
      for (const each of all.batters) expect(top.includes(each.name), each.name).toBe(each.runs === most);
    }

    const [best] = [...all.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
    const bowled = textOf(match, { query: 'best_bowler', innings: asked });
    if (!best?.wickets) expect(bowled).toMatch(/^REFUSED No bowler/);
    else {
      expect(bowled).toContain(` ${best.wickets}/${best.runs}`);
      for (const each of all.bowlers) expect(bowled.includes(each.name)).toBe(each.wickets === best.wickets && each.runs === best.runs);
    }

    const last = all.out.at(-1);
    const wicket = textOf(match, { query: 'last_wicket', innings: asked });
    if (!last) expect(wicket).toMatch(/^REFUSED No wicket/);
    else {
      expect(wicket).toContain(` was ${last.name} of `);
      expect(wicket).toContain(` in over ${last.over_no} of the ${last.innings === 1 ? 'first' : 'second'} innings`);
      expect(wicket).toContain(`/${all.out.filter((each) => each.innings === last.innings).length}.`);
      expect(wicket.includes(last.kind === 'run_out' ? 'run out' : last.bowler)).toBe(true);
    }

    for (const player of playersOf(match.teams)) {
      const text = textOf(match, { query: 'player_figures', player, innings: asked });
      const bat = all.batters.find((each) => each.name === player);
      const bowl = all.bowlers.find((each) => each.name === player);
      if (!all.present.some((each) => each.name === player)) expect(text).toMatch(/^REFUSED .* hasn’t faced or bowled/);
      if (bat) expect(text).toMatch(new RegExp(` ${bat.runs} runs? off ${bat.balls} balls?\\b`));
      if (bowl) expect(text).toContain(` ${bowl.wickets}/${bowl.runs} in ${overs(bowl.legal)} overs`);
      if (bat) expect(text.includes('not out')).toBe(!all.out.some((each) => each.name === player));
    }
    for (const over of range(1, 20)) {
      const text = textOf(match, { query: 'over_runs', over, innings: asked });
      const found = one.overs.find((each) => each.over_no === over);
      if (!found) expect(text).toMatch(/^REFUSED Over/);
      else expect(text).toMatch(new RegExp(` scored ${found.runs} runs? .*in over ${over} of the ${word} innings`));
      const isOngoing = found && found.legal < 6 && (asked ?? current) === current && row.status === 'live';
      expect(text.includes('so far')).toBe(Boolean(isOngoing));
    }
  }
  const target = textOf(match, { query: 'target' });
  if (current === 1) expect(target).toMatch(/^REFUSED There is no target/);
  else {
    expect(target).toContain(` ${row.target}. `);
    if (row.status === 'live') expect(target).toContain(`need ${row.target - row.score} more run`);
    if (row.status === 'live') expect(target).toContain(` from ${120 - row.legal_balls} ball`);
  }
}

it.each<Scenario>(['standard', 'extras', 'all_out', 'tie'])('matches a separate count before, during and after a %s match', async (scenario) => {
  const store = await openStore(pool, 'sandbox');
  expect(await readAskMatch(pool, 'sandbox')).toBeNull();
  await store.start({ seed: '42', scenario });
  await checkAll('sandbox');
  let innings = 1;
  for (let n = 1, isDone = false; !isDone; n++) {
    const ball = await bowlNext(store);
    isDone = ball.result !== null;
    const now = (await store.getMatch()).currentInnings;
    // The first balls, the change of innings, the end, and some in between.
    if (n <= 3 || n % 25 === 0 || now !== innings || isDone) await checkAll('sandbox');
    innings = now;
  }
}, 60_000);

it('uses only the current match, from the moment the last one ends', async () => {
  const store: MatchStore = await openStore(pool, 'demo');
  let ball = await bowlNext(store);
  while (!ball.result) ball = await bowlNext(store);
  const match = (await readAskMatch(pool, 'demo'))!;
  expect([match.balls.length, match.asOfSeq]).toEqual([0, ball.seq]);
  expect(textOf(match, { query: 'score', innings: null })).toBe(`${match.teams[0]} are 0/0 after 0.0 overs in the first innings.`);
  await checkAll('demo');
  await bowlNext(store);
  await checkAll('demo');
}, 60_000);

// ---- Rules and ties, on balls written by hand

const [a, b] = ['Rovan Teakwell', 'Ishaan Quillmere'];
const [x, y] = ['Pravin Oakenshaw', 'Silas Cragwell'];
const ball = (more: Partial<AskBall> = {}): AskBall => ({
  innings: 1, over: 1, runs: more.batterRuns ?? 0, batterRuns: 0, extrasType: null, legalBall: true, striker: a, nonStriker: b, bowler: x,
  wicket: Boolean(more.dismissal), dismissal: null, ...more,
});
const match = (...balls: AskBall[]): AskMatch => ({ teams: [HARBOUR_KITES.team, GRANITE_FOXES.team], isCompleted: false, asOfSeq: 9, balls });
const caught = { kind: 'caught', playerOut: a, fielder: y } as const;

it('charges byes, wides and run-outs to the right people', () => {
  const played = match(
    ball({ batterRuns: 4 }),
    ball({ extrasType: 'wide', runs: 1, legalBall: false }),
    ball({ extrasType: 'no_ball', runs: 1, legalBall: false }),
    ball({ extrasType: 'bye', runs: 4 }),
    ball({ extrasType: 'leg_bye', runs: 2 }),
    ball({ dismissal: { kind: 'run_out', playerOut: b, fielder: y } }),
  );
  // 4 balls and the no-ball were faced, but not the wide.
  expect(textOf(played, { query: 'player_figures', player: a, innings: null })).toBe(`${a} (Harbour Kites): 4 runs off 5 balls in the first innings, not out.`);
  expect(textOf(played, { query: 'player_figures', player: b, innings: null })).toBe(`${b} (Harbour Kites): 0 runs off 0 balls in the first innings, run out by ${y}.`);
  expect(textOf(played, { query: 'player_figures', player: x, innings: null })).toBe(`${x} (Granite Foxes): 0/6 in 0.4 overs, bowling in the first innings.`);
  expect(textOf(played, { query: 'over_runs', over: 1, innings: null })).toBe('Harbour Kites have scored 12 runs so far in over 1 of the first innings.');
  expect(textOf(played, { query: 'best_bowler', innings: null })).toBe('REFUSED No bowler has taken a wicket in this match yet.');
  expect(textOf(played, { query: 'last_wicket', innings: null })).toBe(
    `The last wicket in this match was ${b} of Harbour Kites, run out by ${y}, in over 1 of the first innings. That made it 12/1.`,
  );
});

it('names everyone in a tie, and only them', () => {
  const played = match(
    ball({ batterRuns: 2 }), ball({ batterRuns: 1 }), ball({ striker: b, nonStriker: a, batterRuns: 3 }),
    ball({ dismissal: caught }), ball({ over: 2, bowler: y, striker: b, nonStriker: 'Tobin Marrowby', batterRuns: 6 }),
    ball({ over: 2, bowler: y, striker: 'Tobin Marrowby', nonStriker: b, dismissal: { kind: 'bowled', playerOut: 'Tobin Marrowby', fielder: null } }),
  );
  expect(textOf(match(...played.balls.slice(0, 4)), { query: 'top_scorer', innings: null })).toBe(
    `There is a tie for top scorer in this match, on 3 runs: ${a} (Harbour Kites, first innings, 3 balls) and ${b} (Harbour Kites, first innings, 1 ball).`,
  );
  // Both have 1/6. Fewer runs would win, but fewer balls doesn't.
  expect(textOf(played, { query: 'best_bowler', innings: 1 })).toBe(
    `There is a tie for best bowler in the first innings, on 1/6: ${x} (Granite Foxes, first innings, 0.4 overs) and ${y} (Granite Foxes, first innings, 0.2 overs).`,
  );
  const cheaper = match(...played.balls, ball({ over: 3, batterRuns: 1, striker: b }));
  expect(textOf(cheaper, { query: 'best_bowler', innings: 1 })).toContain(`is ${y}, with 1/6 in 0.2 overs for Granite Foxes`);
});
