// The commentary request and the line checker. Never calls Google.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createAiQuota } from '../src/server/ai-quota.js';
import { createAi } from '../src/server/ai.js';
import { checkLine, lineKey, surname, type BallFacts, type RejectionReason } from '../src/server/commentary-check.js';
import { askForLines, factsOf, labelOf, readLines, tableOf } from '../src/server/commentary.js';
import { newCycle, nextDelivery, startMatch } from '../src/server/match.js';
import { SQUADS } from '../src/server/squads.js';
import { countBall } from '../src/shared/scoreboard.js';
import { answer, startFakeGemini, type FakeGemini } from './fake-gemini.js';

/** Over 13, ball 3: Nettlecombe to Teakwell, with Oduvar at the other end. 87/3 afterwards. */
const DOT: BallFacts = {
  over: 13, ball: 3, legalBall: true, bowler: 'Jasper Nettlecombe', striker: 'Rovan Teakwell', nonStriker: 'Kelan Oduvar',
  batterRuns: 0, extras: 0, extrasType: null, dismissal: null, freeHit: false, score: 87, wickets: 3, target: null, result: null,
};
const runs = (batterRuns: number, more: Partial<BallFacts> = {}): BallFacts => ({ ...DOT, batterRuns, ...more });
const extra = (extrasType: BallFacts['extrasType'], extras = 1): BallFacts => ({
  ...DOT, extrasType, extras, legalBall: extrasType === 'bye' || extrasType === 'leg_bye',
});
const out = (kind: 'bowled' | 'caught' | 'lbw' | 'run_out' | 'stumped', fielder: string | null = null, playerOut = DOT.striker): BallFacts => ({
  ...DOT, dismissal: { kind, playerOut, fielder },
});
const FOUR = runs(4);
const SIX = runs(6);
const CAUGHT = out('caught', 'Devrik Sandhollow');
const RUN_OUT = out('run_out', 'Devrik Sandhollow', 'Kelan Oduvar');
const CHASE = runs(1, { target: 165 });
const WON = runs(4, { target: 165, score: 166, result: 'Harbour Kites won by 7 wickets' });
const WON_BY_RUNS = { ...DOT, target: 100, result: 'Granite Foxes won by 12 runs' };

const GOOD: [string, BallFacts][] = [
  ['Nettlecombe to Teakwell, no run.', DOT],
  ['Teakwell faces Nettlecombe and it is a dot ball', DOT],
  ['No run from that one, the score stays at 87/3.', DOT],
  ['Nothing from this one: no run', DOT],
  ['Zero runs off Nettlecombe', DOT],
  ['Over 13, ball 3: Teakwell takes no run', DOT],
  ['Dot ball, three down', DOT],
  ['Nettlecombe to Teakwell, Teakwell takes 1 run, making it 87/3, targeting 165.', CHASE],
  ['Nettlecombe to Teakwell, a dot ball on ball 3, keeping the score at 87/3.', DOT],
  ['Dot ball bowled by Nettlecombe to Teakwell', DOT],
  ['Jasper Nettlecombe bowls to Rovan Teakwell, no run', DOT],
  ['The third ball of over 13 is a dot', DOT],
  ['The score is eighty-seven for three after a dot ball', DOT],
  ['Teakwell is not out, no run', DOT],
  ['Teakwell takes a single off Nettlecombe', runs(1)],
  ['One run for Teakwell, 87 for 3', runs(1)],
  ['That one brings one run.', runs(1)],
  ['Nettlecombe concedes one to Teakwell', runs(1)],
  ['Teakwell and Oduvar run two', runs(2)],
  ['A couple of runs for Teakwell', runs(2)],
  ['Three runs, and the total moves to 87', runs(3)],
  ['Teakwell hits Nettlecombe for four!', FOUR],
  ['FOUR! Teakwell finds the boundary', FOUR],
  ['Four runs to Teakwell, 87-3', FOUR],
  ["Teakwell's boundary takes the score to 87", FOUR],
  ['Nettlecombe to Teakwell, and Teakwell hits four for 87/3.', FOUR],
  ['Nettlecombe to Teakwell, a dot ball on ball 3 for 87/3', DOT],
  ['Nettlecombe to Teakwell and Teakwell hits four, score 87/3.', FOUR],
  ['Six! Teakwell scores six off Nettlecombe', SIX],
  ['Maximum for Teakwell', SIX],
  ['Teakwell hits the free hit for six', { ...SIX, freeHit: true }],
  ['Wide from Nettlecombe, one extra', extra('wide')],
  ['Nettlecombe bowls a wide to Teakwell, 1 run added', extra('wide')],
  ['No-ball by Nettlecombe, one run', extra('no_ball')],
  ['Nettlecombe to Teakwell concedes a wide, 1 extra, score 87/3', extra('wide')],
  ['Nettlecombe to Teakwell, resulting in 1 leg-bye', extra('leg_bye')],
  ['No ball called, the total goes to 87', extra('no_ball')],
  ['Four byes, 87/3', extra('bye', 4)],
  ['A leg-bye brings one run', extra('leg_bye')],
  ['Two leg byes off Nettlecombe', extra('leg_bye', 2)],
  ['OUT! Teakwell is bowled by Nettlecombe', out('bowled')],
  ['Nettlecombe bowled Teakwell, 87/3', out('bowled')],
  ['The third wicket falls: Teakwell bowled', out('bowled')],
  ['Teakwell is out lbw to Nettlecombe', out('lbw')],
  ['Leg before wicket! Teakwell departs', out('lbw')],
  ['Teakwell caught by Sandhollow off Nettlecombe', CAUGHT],
  ['Sandhollow takes the catch and Teakwell is gone', CAUGHT],
  ['Caught and bowled! Nettlecombe dismisses Teakwell', out('caught', DOT.bowler)],
  ['Teakwell is stumped by Quillmere', out('stumped', 'Ishaan Quillmere')],
  ['Oduvar is run out by Sandhollow', RUN_OUT],
  ['Run out! Oduvar departs, 87 for 3', RUN_OUT],
  ['Teakwell takes a single, chasing 165', CHASE],
  ['One run to Teakwell, the target is 165', CHASE],
  ['Teakwell hits four and Harbour Kites win by seven wickets', WON],
  ['No run, and Granite Foxes won by 12 runs', WON_BY_RUNS],
  ['Nettlecombe to Teakwell, one run, Harbour Kites won by 1 wicket', runs(1, { target: 165, score: 165, wickets: 9, result: 'Harbour Kites won by 1 wicket' })],
  ['The match is tied after no run', { ...DOT, target: 88, result: 'Match tied' }],
  ['12.3: no run', DOT],
  ['Over 13 ends with a dot ball', runs(0, { ball: 6 })],
];

const BAD: [RejectionReason | RejectionReason[], string, BallFacts][] = [
  // Numbers
  ['wrong_number', 'No run, 88/3', DOT],
  ['wrong_number', 'No run, the score is ninety-one', DOT],
  ['wrong_number', 'Over 12, ball 3: no run', DOT],
  ['wrong_number', 'Over 13, ball 4: no run', DOT],
  ['wrong_number', '13.3: no run', DOT],
  ['wrong_number', 'No run, 87 for 4', DOT],
  ['wrong_number', 'Teakwell hits four for 88/3', FOUR],
  ['wrong_number', 'Two runs for Teakwell', runs(1)],
  ['wrong_number', 'Teakwell moves to 45 with a single', runs(1)],
  ['wrong_number', 'Teakwell reaches 87 with a single', runs(1)],
  ['wrong_number', 'One run, chasing 170', CHASE],
  ['wrong_number', 'One run, targeting 170', CHASE],
  ['wrong_event', 'One run, targeting 165', runs(1)],
  ['wrong_number', 'One run, 78 more', CHASE],
  ['wrong_number', 'One hundred and five up with no run', DOT],
  ['wrong_number', 'Four runs and a win by six wickets', WON],
  ['wrong_number', 'Three byes', extra('bye', 4)],
  ['wrong_event', 'Teakwell takes three', runs(1)],
  // Names
  ['wrong_name', 'Nettlecombe to Marrowby, no run', DOT],
  [['wrong_name', 'unknown_word'], 'Kohli takes a single', runs(1)],
  ['wrong_name', 'A single for Kohli', runs(1)],
  ['wrong_name', 'Teakwell caught by Brightmoor', CAUGHT],
  ['wrong_name', 'Jasper Teakwell takes a single', runs(1)],
  ['wrong_name', 'No run, Harbour Kites 87/3', DOT],
  ['wrong_name', 'Four, and Granite Foxes win by 7 wickets', WON],
  // Events
  ['wrong_event', 'Teakwell hits a six', FOUR],
  ['wrong_event', 'Teakwell hits it for 6', FOUR],
  ['wrong_event', 'Maximum for Teakwell', FOUR],
  ['wrong_event', 'Teakwell hits four', SIX],
  ['wrong_event', 'Teakwell finds the boundary', runs(1)],
  ['wrong_event', 'Teakwell is out', DOT],
  ['wrong_event', 'Wicket for Nettlecombe', DOT],
  ['wrong_event', 'Teakwell bowled by Nettlecombe', DOT],
  ['wrong_event', 'Caught! 87/3', DOT],
  ['wrong_event', 'Dot ball to Teakwell', runs(1)],
  ['wrong_event', 'Nettlecombe to Teakwell, no run', CAUGHT],
  ['wrong_event', 'Teakwell is not out', CAUGHT],
  ['wrong_event', 'Teakwell is bowled', CAUGHT],
  ['wrong_event', 'Teakwell is caught and bowled', CAUGHT],
  ['wrong_event', 'Teakwell is run out', CAUGHT],
  ['wrong_event', 'Teakwell is lbw', out('stumped', 'Ishaan Quillmere')],
  ['wrong_event', 'Teakwell is run out by Sandhollow', RUN_OUT],
  ['wrong_event', 'Nettlecombe caught by Sandhollow', CAUGHT],
  ['wrong_event', 'Wide from Nettlecombe', extra('no_ball')],
  ['wrong_event', 'Wide from Nettlecombe', runs(1)],
  ['wrong_event', 'No-ball, one run', extra('wide')],
  ['wrong_event', 'One bye', extra('leg_bye')],
  ['wrong_event', 'One leg-bye', extra('bye')],
  ['wrong_event', 'One run to Teakwell', extra('leg_bye')],
  ['wrong_event', 'Teakwell hits four byes', extra('bye', 4)],
  ['wrong_event', 'Nettlecombe to Teakwell adds four byes', extra('bye', 4)],
  ['wrong_event', 'Teakwell concedes a wide', extra('wide')],
  ['wrong_event', 'No run off the free hit', DOT],
  ['wrong_event', 'Teakwell to Nettlecombe, no run', DOT],
  ['wrong_event', 'Nettlecombe hits four', FOUR],
  ['wrong_event', 'Oduvar takes a single', runs(1)],
  ['wrong_event', 'Nettlecombe to Teakwell and Oduvar hits four', FOUR],
  ['wrong_event', 'Four, and the match is won', FOUR],
  ['wrong_event', 'Four, and the match is tied', WON],
  ['wrong_event', 'No run to end the over', DOT],
  // History
  ['history', 'Teakwell hits the third four', FOUR],
  ['history', 'Teakwell hits four again', FOUR],
  ['history', 'Another dot ball', DOT],
  ['history', 'Nettlecombe keeps it at 87/3', DOT],
  ['wrong_number', 'A dot ball, keeping the score at 88/3', DOT],
  ['history', 'Four more for the partnership', FOUR],
  ['history', 'Back-to-back boundaries', FOUR],
  ['history', 'Four fours in a row', FOUR],
  ['history', 'Teakwell keeps scoring, one run', runs(1)],
  ['history', 'The first boundary for Teakwell', FOUR],
  ['wrong_number', 'The second wicket: Teakwell bowled', out('bowled')],
  // Invented
  ['invented', 'Nettlecombe bowls a yorker, no run', DOT],
  ['invented', 'A slower ball, no run', DOT],
  ['invented', 'Teakwell drives for four', FOUR],
  ['invented', 'Teakwell defends, no run', DOT],
  ['invented', 'Teakwell leaves it, no run', DOT],
  ['invented', 'Four through the covers', FOUR],
  ['invented', 'Teakwell takes one to third man', runs(1)],
  ['invented', 'Four down the leg side', FOUR],
  ['invented', 'Caught by Sandhollow at slip', CAUGHT],
  ['invented', 'Nettlecombe at 140 kph, no run', DOT],
  ['invented', 'A quick single for Teakwell', runs(1)],
  ['invented', 'Six, and the crowd goes wild', SIX],
  ['unknown_word', 'A magnificent six', SIX],
  ['unknown_word', 'He takes a single', runs(1)],
  // Form
  ['empty', '', DOT],
  ['empty', '   ', DOT],
  ['empty', '...', DOT],
  ['too_long', `No run${', no run'.repeat(12)}`, DOT],
  ['not_plain_text', '<b>No run</b>', DOT],
  ['not_plain_text', '**No run**', DOT],
  ['not_plain_text', 'Four! 🎉', FOUR],
  ['not_plain_text', 'No run\nWide', DOT],
  ['not_plain_text', 'कोई रन नहीं', DOT],
];

/** Subtly false lines, found while trying to get past the checker. Any reason will do. */
const FALSE_LINES: [string, BallFacts][] = [
  ['Three runs for Teakwell', DOT],
  ['Teakwell scores 13', DOT],
  ['Teakwell takes 3', DOT],
  ['Three wickets for Nettlecombe', DOT],
  ['Nettlecombe has three wickets', DOT],
  ['Nettlecombe has 3 wickets', DOT],
  ['Teakwell has 87', DOT],
  ['Teakwell has 87 runs', DOT],
  ['87 for Teakwell', DOT],
  ['Nettlecombe concedes 87', DOT],
  ['No run after 3 balls', DOT],
  ['No run after three deliveries', DOT],
  ['Nettlecombe gives nothing, 13 runs', DOT],
  ['One wicket', runs(0, { wickets: 1 })],
  ['One wicket for Nettlecombe', runs(0, { wickets: 1 })],
  ['1 wicket', runs(0, { wickets: 1 })],
  ['Oduvar faces and there is no run', DOT],
  ['Teakwell bowls, no run', DOT],
  ['Four byes', FOUR],
  ['Teakwell gets four', extra('bye', 4)],
  ['Four! 87/3', extra('bye', 4)],
  ['Boundary, four byes', extra('bye', 4)],
  ['Four for Teakwell, byes', extra('bye', 4)],
  ['Nothing from the ball', FOUR],
  ['No score', FOUR],
  ['Teakwell hits it all over', DOT],
  ['Teakwell hits it over', DOT],
  ['Teakwell hits a boundary', DOT],
  ['Teakwell falls to Nettlecombe', DOT],
  ['Teakwell goes', DOT],
  ['Teakwell goes for four', CAUGHT],
  ['Four and out', CAUGHT],
  ['Sandhollow bowls Teakwell', CAUGHT],
  ['Sandhollow dismisses Teakwell', CAUGHT],
  ['Teakwell run out by Sandhollow', CAUGHT],
  ['Teakwell out, caught by Nettlecombe', CAUGHT],
  ['Caught by Teakwell, Sandhollow departs', CAUGHT],
  ['Oduvar out caught', CAUGHT],
  ['Teakwell caught, Oduvar out', CAUGHT],
  ['Nettlecombe out', CAUGHT],
  ['Out! Nettlecombe goes', CAUGHT],
  ['Nettlecombe runs out Oduvar', RUN_OUT],
  ['Nettlecombe takes the wicket of Oduvar, run out', RUN_OUT],
  ['Oduvar out, wicket to Nettlecombe', RUN_OUT],
  ['Teakwell gone, run out', RUN_OUT],
  ['Wide and a no-ball', extra('wide')],
  ['Wide, and out', extra('wide')],
  ['Wide, Teakwell scores', extra('wide')],
  ['Two wides', extra('wide')],
  ['A wide, five runs', extra('wide')],
  ['One run off the bat', extra('wide')],
  ['Teakwell runs one', extra('wide')],
  ['Wide by Teakwell', extra('wide')],
  ['A single and a boundary', runs(1)],
  ['A single, all out', runs(1)],
  ['Six wickets down after a single', runs(1)],
  ['Runs come', DOT],
  ['Teakwell scores', DOT],
  ['Teakwell adds to the total', DOT],
  ['Teakwell gets off the mark', runs(1)],
  ['Teakwell hits a four, 4 wickets down', FOUR],
  ['Teakwell hits it for 4 runs, 1 run', FOUR],
  ['Boundary for Oduvar', FOUR],
  ['Boundary for Nettlecombe', FOUR],
  ['Four by Oduvar', FOUR],
  ['Nettlecombe scores four', FOUR],
  ['Teakwell concedes four', FOUR],
  ['The target is 88', DOT],
  ['Teakwell has the match', FOUR],
  ['Wins for Teakwell', FOUR],
  ['No run, 87 needed', DOT],
  ['Teakwell hits two boundaries', FOUR],
  ['Over 13 done, no run', DOT],
  ['Teakwell takes the total to 87 with 4', runs(1)],
  ['87th run', runs(1)],
  ['The run chase is on', runs(1)],
  ['The innings is over', DOT],
  ['No out', CAUGHT],
  ['Nettlecombe to Oduvar', DOT],
  ['Score 3 for 87', DOT],
  ['Three for eighty-seven', DOT],
  ['Teakwell and Nettlecombe run two', runs(2)],
  ['Oduvar hits two', runs(2)],
  ['Double for Teakwell', runs(2)],
  ['Nettlecombe catches Teakwell', CAUGHT],
  ['Teakwell catches', CAUGHT],
  ['Oduvar takes the catch', CAUGHT],
  ['Three down', runs(3, { wickets: 2 })],
  ['Teakwell gives a catch', DOT],
  ['A wicket ball', DOT],
  ['Teakwell scores one, then one', runs(1)],
  ['One and one', runs(1)],
  ['Teakwell and Oduvar take one', extra('wide')],
  ['No wide', extra('wide')],
  ['Not a wide', DOT],
  ['No four', FOUR],
  ['Not four', FOUR],
  ['Teakwell does not score', FOUR],
  ['Teakwell does not hit it', DOT],
];

describe('the line checker', () => {
  it('has at least 60 examples', () => expect(GOOD.length + BAD.length).toBeGreaterThanOrEqual(60));

  it.each(GOOD)('accepts %j', (line, ball) => expect(checkLine(line, ball)).toBeNull());

  it.each(BAD)('rejects as %s: %j', (reason, line, ball) => {
    const rejection = checkLine(line, ball);
    expect([reason].flat()).toContain(rejection?.reason);
  });

  it.each(FALSE_LINES)('sees that %j is false', (line, ball) => expect(checkLine(line, ball)).not.toBeNull());

  it('accepts exactly 100 characters', () => {
    const line = 'Nettlecombe to Teakwell, no run'.padEnd(99, '.');
    expect(checkLine(`${line}.`, DOT)).toBeNull();
    expect(checkLine(`${line}..`, DOT)).toEqual({ reason: 'too_long', detail: '101 characters' });
  });

  it('rejects anything that is not text', () => {
    for (const value of [null, undefined, 4, {}, ['No run']]) expect(checkLine(value, DOT)?.reason).toBe('not_plain_text');
  });

  it('rejects a line already used, whatever its case and punctuation', () => {
    const used = new Set([lineKey('No run, 87/3.')]);
    expect(checkLine('NO RUN: 87/3', DOT, used)?.reason).toBe('repeated_line');
    expect(checkLine('No run.', DOT, used)).toBeNull();
  });
});

/** Every ball of one simulated match, with everything the checker knows about it. */
function matchFacts(seed: string, scenario: 'standard' | 'extras' = 'extras'): BallFacts[] {
  const facts: BallFacts[] = [];
  let state = startMatch(newCycle(seed, 1, 1, scenario));
  for (let seq = 1; ; seq++) {
    const next = nextDelivery(state, seq);
    facts.push(factsOf({ ...next.ball, result: next.result }, countBall(state.innings, next.ball)));
    if (next.result !== null) return facts;
    state = next.state;
  }
}

/** A true line that has everything that makes this ball different from others. */
function trueLine(ball: BallFacts): string {
  const { dismissal, extrasType, extras, batterRuns } = ball;
  const what = dismissal
    ? `${surname(dismissal.playerOut)} is out ${dismissal.kind.replace('run_out', 'run out')}`
    : extrasType ? `${extras} ${extrasType.replace('_', '-')}${extras > 1 ? 's' : ''}` : `${batterRuns} runs`;
  return `Over ${ball.over}, ball ${ball.ball}: ${surname(ball.bowler)} to ${surname(ball.striker)}, ${what}, ${ball.score}/${ball.wickets}`;
}

describe('matching lines to balls', () => {
  const balls = matchFacts('labels');
  const entries = balls.map((ball, index) => `${labelOf(index)}|${trueLine(ball)}`);
  const isTrueOf = (line: string, ball: BallFacts) => line === trueLine(ball);

  it('accepts true lines for every kind of ball, in any order', () => {
    for (const answers of [entries, [...entries].reverse()]) {
      const { results, extra } = readLines(answers, balls);
      expect(extra).toBe(0);
      results.forEach((result, index) => expect(result, trueLine(balls[index]!)).toEqual({ outcome: 'accepted', line: trueLine(balls[index]!) }));
    }
  });

  it('leaves out only the ball whose line is missing', () => {
    const { results } = readLines(entries.filter((_, index) => index !== 5), balls);
    expect(results.map((each, index) => (each.outcome === 'accepted' ? -1 : index)).filter((index) => index >= 0)).toEqual([5]);
    expect(results[5]).toEqual({ outcome: 'missing' });
  });

  it('never uses a line with an unknown label, or none', () => {
    const { results, extra } = readLines(['9999z|No run', '1|No run', 'No run', 7, null, `${balls.length + 1}a|No run`], balls);
    expect(extra).toBe(6);
    expect(results.every((each) => each.outcome === 'missing')).toBe(true);
  });

  it('uses no line of a repeated label', () => {
    const { results } = readLines([...entries, `${labelOf(3)}|${trueLine(balls[8]!)}`], balls);
    expect(results[3]).toMatchObject({ outcome: 'rejected', rejection: { reason: 'repeated_label' } });
    expect(results[8]!.outcome).toBe('accepted');
  });

  it('rejects the lines when any two labels are swapped', () => {
    for (let a = 0; a < balls.length; a++) {
      for (const b of [a + 1, a + 2, a + 7, balls.length - 1 - a]) {
        if (b >= balls.length || a === b) continue;
        const swapped = readLines([`${labelOf(a)}|${trueLine(balls[b]!)}`, `${labelOf(b)}|${trueLine(balls[a]!)}`], balls).results;
        expect(swapped.filter((each) => each.outcome === 'accepted'), `${a} and ${b}`).toEqual([]);
      }
    }
  });

  it('rejects every line when they all slip by one ball', () => {
    const slipped = readLines(balls.slice(1).map((ball, index) => `${labelOf(index)}|${trueLine(ball)}`), balls).results;
    slipped.forEach((each, index) => {
      if (each.outcome === 'accepted') expect(isTrueOf(each.line, balls[index]!)).toBe(true);
    });
    expect(slipped.filter((each) => each.outcome === 'accepted')).toEqual([]);
  });

  it('copes with an answer that is not a list', () => {
    for (const value of [null, {}, 'text', 5]) {
      expect(readLines(value, balls.slice(0, 2)).results).toEqual([{ outcome: 'missing' }, { outcome: 'missing' }]);
    }
  });

  it('uses the same line for only one of two balls', () => {
    const two = [DOT, { ...DOT, ball: 4 }];
    const { results } = readLines([`${labelOf(0)}|No run`, `${labelOf(1)}|No run!`], two);
    expect(results.map((each) => each.outcome)).toEqual(['accepted', 'rejected']);
  });
});

describe('the request', () => {
  let gemini: FakeGemini;
  beforeAll(async () => {
    gemini = await startFakeGemini();
  });
  afterAll(() => gemini.stop());
  beforeEach(() => {
    gemini.requests.length = 0;
  });
  const aiWith = (rpd = 1e6) =>
    createAi({ settings: gemini.settings(), quota: createAiQuota({ rpm: 1e6, tpm: 1e9, rpd }), baseUrl: gemini.baseUrl });

  it('sends one compact row for each ball, with stored facts only', () => {
    expect(tableOf([DOT, extra('wide'), CAUGHT, out('caught', DOT.bowler), RUN_OUT, { ...WON, freeHit: true }]).split('\n')).toEqual([
      `${labelOf(0)}|13|3|Nettlecombe to Teakwell|no run|87/3|Oduvar`,
      `${labelOf(1)}|13|3|Nettlecombe to Teakwell|wide, 1 extra|87/3|Oduvar`,
      `${labelOf(2)}|13|3|Nettlecombe to Teakwell|OUT Teakwell, caught by Sandhollow|87/3|Oduvar`,
      `${labelOf(3)}|13|3|Nettlecombe to Teakwell|OUT Teakwell, caught and bowled|87/3|Oduvar`,
      `${labelOf(4)}|13|3|Nettlecombe to Teakwell|OUT Oduvar, run out by Sandhollow|87/3|Oduvar`,
      `${labelOf(5)}|13|3|Nettlecombe to Teakwell|free hit, four|166/3|Oduvar|165|Harbour Kites won by 7 wickets`,
    ]);
  });

  it('has a different label for each of 1,000 balls, and no two players share a surname', () => {
    expect(new Set(Array.from({ length: 1000 }, (_, index) => labelOf(index))).size).toBe(1000);
    const surnames = SQUADS.flatMap(({ players }) => players.map(({ name }) => surname(name)));
    expect(new Set(surnames).size).toBe(surnames.length);
  });

  it('asks once for the whole batch, with room for a long answer', async () => {
    const balls = matchFacts('request');
    gemini.respond = () => ({ body: answer(balls.map((ball, index) => `${labelOf(index)}|${trueLine(ball)}`)) });
    const { lines, reply } = await askForLines(aiWith(), balls, 5000);
    expect(gemini.requests).toHaveLength(1);
    expect(lines.results.every((each) => each.outcome === 'accepted')).toBe(true);
    expect(reply).toMatchObject({ tokens: 408, inputTokens: 400 });
    const { generationConfig } = JSON.parse(gemini.requests[0]!.raw);
    expect(generationConfig.maxOutputTokens).toBe(512 + 60 * balls.length);
    expect(gemini.requests[0]!.message).toBe(tableOf(balls));
  });

  it('leaves the output limit of other callers at 512', async () => {
    gemini.respond = () => ({ body: answer({}) });
    await aiWith().ask({ feature: 'chat', instructions: '', input: 'hello', schema: {}, timeoutMs: 1000 });
    expect(JSON.parse(gemini.requests[0]!.raw).generationConfig.maxOutputTokens).toBe(512);
  });

  it('uses no line of an answer that was cut short', async () => {
    gemini.respond = () => ({ body: answer([`${labelOf(0)}|No run`], { candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: `["${labelOf(0)}|No run"]` }] } }] }) });
    const { lines, reply } = await askForLines(aiWith(), [DOT], 1000);
    expect(reply).toMatchObject({ outcome: 'failed', reason: 'unreadable' });
    expect(lines.results).toEqual([{ outcome: 'missing' }]);
  });

  it('may use 50% of the day, apart from chat', async () => {
    gemini.respond = () => ({ body: answer([]) });
    const ai = aiWith(10);
    for (let n = 0; n < 8; n++) await askForLines(ai, [DOT], 1000);
    expect(gemini.requests).toHaveLength(5);
    expect(await ai.ask({ feature: 'chat', instructions: '', input: 'hello', schema: {}, timeoutMs: 1000 })).toMatchObject({ outcome: 'answered' });
  });
});
