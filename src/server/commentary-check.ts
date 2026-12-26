// Decides whether a line of commentary says only what is true of its own ball (SPEC 3.11).
// Pure. When in doubt it rejects: a rejected line is asked for again, but a false one would stay.

import type { Ball } from '../shared/types.js';
import { ALLOWED, HISTORY, INVENTED } from './commentary-words.js';
import { SQUADS } from './squads.js';

export const MAX_LINE_LENGTH = 100;

/** Everything that Gemini is told about a ball, apart from its label. */
export interface BallFacts
  extends Pick<
    Ball,
    | 'over' | 'ball' | 'legalBall' | 'striker' | 'nonStriker' | 'bowler' | 'batterRuns' | 'extras'
    | 'extrasType' | 'dismissal' | 'freeHit' | 'result'
  > {
  /** Just after this ball. */
  score: number;
  wickets: number;
  target: number | null;
}

export type RejectionReason =
  | 'empty'
  | 'too_long'
  | 'not_plain_text'
  /** A number that isn't in the ball's facts, or that stands for something else. */
  | 'wrong_number'
  /** A player or team that isn't in the ball. */
  | 'wrong_name'
  /** Something that didn't happen, or that someone else did. */
  | 'wrong_event'
  | 'history'
  | 'invented'
  /** Not on the list of words known to be safe, so it might be invented. */
  | 'unknown_word'
  | 'repeated_line'
  | 'repeated_label';

export interface Rejection {
  reason: RejectionReason;
  detail: string;
}

export const surname = (name: string): string => name.slice(name.lastIndexOf(' ') + 1);

/** Two lines with the same key are the same line. */
export const lineKey = (line: string): string => line.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

class Rejected extends Error {
  constructor(readonly rejection: Rejection) {
    super(rejection.reason);
  }
}
function reject(reason: RejectionReason, detail: string): never {
  throw new Rejected({ reason, detail });
}

/** Null if the line may be used. `used` has the lineKey of every line already accepted. */
export function checkLine(line: unknown, ball: BallFacts, used: ReadonlySet<string> = new Set()): Rejection | null {
  try {
    const text = checkPlain(line);
    const named = markNames(text, ball);
    const marked = joinTerms(named.text);
    checkWordLists(marked);
    const numbered = numbersToDigits(marked);
    checkEvents(numbered, ball, named);
    checkNumbers(numbered, ball, named);
    checkVocabulary(marked);
    if (used.has(lineKey(text))) reject('repeated_line', text);
    return null;
  } catch (error) {
    if (error instanceof Rejected) return error.rejection;
    throw error;
  }
}

function checkPlain(line: unknown): string {
  if (typeof line !== 'string') return reject('not_plain_text', typeof line);
  const text = line.trim();
  if (text === '') reject('empty', '');
  if (text.length > MAX_LINE_LENGTH) reject('too_long', `${text.length} characters`);
  const strange = /[^A-Za-z0-9 .,;:!'’"“”()/&–—-]/u.exec(text);
  if (strange) reject('not_plain_text', JSON.stringify(strange[0]));
  if (!/[A-Za-z]/.test(text)) reject('empty', text);
  return text.replaceAll('’', "'").replace(/[–—]/g, '-');
}

// ---- Names. Each person in the ball becomes a mark such as "§a", so that the checks after this
// one can ask who did what. The winning team, if there is a result, becomes "¤".

interface Named {
  text: string;
  /** The mark of a person, or something that is never in the text if there is nobody. */
  mark(name: string | null): string;
}

/** Letters, because the checks below look for digits. */
const MARKS = 'abcde';
const wordOf = (text: string) => new RegExp(`(?<![A-Za-z-])${text}(?![A-Za-z]|-[A-Za-z])`, 'gi');

const OTHER_NAMES = SQUADS.flatMap(({ team, players }) => [team, ...players.map((player) => player.name)])
  .flatMap((name) => name.split(' '))
  // Ordinary words, or parts of a team's name that say nothing alone.
  .filter((part) => part.length > 3);

function markNames(original: string, ball: BallFacts): Named {
  const { striker, nonStriker, bowler, dismissal, result } = ball;
  const people = [...new Set([bowler, striker, nonStriker, dismissal?.playerOut, dismissal?.fielder])]
    .filter((name) => typeof name === 'string');
  let text = original;
  const winner = result && / won by /.test(result) ? result.split(' won by ')[0]! : null;
  if (winner) {
    text = text.replace(wordOf(`(?:the )?${winner}`), '¤').replace(wordOf(`(?:the )?${surname(winner)}`), '¤');
  }
  const formsOf = (name: string) => [name, surname(name), name.split(' ')[0]!];
  // Every full name first, then surnames, then first names.
  for (const form of [0, 1, 2]) {
    people.forEach((name, index) => {
      const written = formsOf(name)[form]!;
      const isShared = people.some((other) => other !== name && formsOf(other).includes(written));
      if (!isShared) text = text.replace(wordOf(written), `§${MARKS[index]}`);
    });
  }
  for (const other of OTHER_NAMES) if (wordOf(other).test(text)) reject('wrong_name', other);
  // "Jasper Teakwell", from two people in the ball, is nobody.
  if (/§[a-e] §[a-e]/.test(text)) reject('wrong_name', 'two names together');
  // A capital letter inside a sentence means a name, unless the word is an ordinary one.
  for (const [, word] of text.matchAll(/(?<=[a-z0-9,;§¤'-] ?)\b([A-Z][A-Za-z'-]+)/g)) {
    const plain = word!.toLowerCase().replace(/'s$/, '');
    const isKnown = [plain, ...plain.split('-')].some((part) =>
      ALLOWED.has(part) || HISTORY.has(part) || INVENTED.has(part) || NUMBER_WORD.test(part) || ORDINALS.has(part) || part === 'free');
    if (!isKnown) reject('wrong_name', word!);
  }
  return { text: text.toLowerCase(), mark: (name) => (name === null ? '§none' : `§${MARKS[people.indexOf(name)]}`) };
}

// ---- Words

/** Makes each cricket term one word, so that "leg" in "leg-bye" isn't a direction. */
const joinTerms = (text: string): string =>
  text
    .replace(/\bleg[ -]byes?\b/g, (term) => (term.endsWith('s') ? 'legbyes' : 'legbye'))
    .replace(/\bno[ -]balls?\b/g, 'noball')
    .replace(/\bfree[ -]hits?\b/g, 'freehit')
    .replace(/\brun[ -]out\b/g, 'runout')
    .replace(/\b(?:runs|ran) (§[a-e]) out\b/g, 'runout $1')
    .replace(/\b(?:runs|ran) out\b/g, 'runout')
    .replace(/\bnon-striker\b/g, 'nonstriker')
    .replace(/\btargeting (?=\d)/g, 'target ')
    // This says only what the score is, not that it was the same before.
    .replace(/\b(?:keeps|keeping) (?:the )?(score|total) (?=at|on)/g, '$1 ')
    .replace(/\bleg[ -]before(?:[ -]wicket)?\b|\bl\.b\.w\.?/g, 'lbw')
    .replace(/\bc ?(?:&|and) ?b\b|\bcaught(?:-|\s)(?:&|and)(?:-|\s)bowled\b/g, 'caughtandbowled')
    .replace(/\b(\d+)(?:st|nd|rd|th)\b/g, '#$1');

function checkWordLists(text: string): void {
  if (/\bthird[ -]man\b/.test(text)) reject('invented', 'third man');
  if (/\bin a row\b|\bso far\b|\bon the trot\b/.test(text)) reject('history', 'in a row');
  if (/\b(?:it|this|that|all|goes) over\b/.test(text)) reject('invented', 'over');
  if (/§[a-e] leaves (?:it|this|that|the ball|the delivery|alone)/.test(text)) reject('invented', 'leaves');
  for (const word of wordsIn(text)) {
    if (INVENTED.has(word)) reject('invented', word);
    if (HISTORY.has(word)) reject('history', word);
  }
}

/** Whole words, and the parts of any with a hyphen. */
const wordsIn = (text: string): string[] =>
  (text.replace(/§[a-e]/g, '§').match(/[a-z][a-z'-]*/g) ?? [])
    .map((word) => word.replace(/'s$|'$/, '').replace(/-+$/, ''))
    .flatMap((word) => (word.includes('-') ? [word, ...word.split('-')] : [word]));

function checkVocabulary(text: string): void {
  for (const word of wordsIn(text)) {
    if (word === '' || word === 's' || word.includes('-')) continue;
    if (ALLOWED.has(word) || NUMBER_WORD.test(word) || ORDINALS.has(word) || word === 'caughtandbowled') continue;
    reject('unknown_word', word);
  }
}

// ---- Numbers. Words become digits first, so there is one set of rules.

const UNITS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const TEENS = ['ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const ORDINAL_WORDS = [
  'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth', 'eleventh', 'twelfth',
  'thirteenth', 'fourteenth', 'fifteenth', 'sixteenth', 'seventeenth', 'eighteenth', 'nineteenth', 'twentieth',
];
const ORDINALS: ReadonlySet<string> = new Set(ORDINAL_WORDS);
const NUMBER_WORD = new RegExp(
  `^(?:${[...UNITS, ...TEENS, ...TENS].join('|')}|hundred|zero|nil|nought|single|singles|double|couple|dozen|half|scoreless|runless)$`,
);

const BELOW_TEN = UNITS.join('|');
const BELOW_TWENTY = [...TEENS, ...UNITS].join('|');
const BELOW_HUNDRED = `(?:${TENS.join('|')})(?:[ -](?:${BELOW_TEN}))?|${BELOW_TWENTY}`;
const NUMBER_IN_WORDS = new RegExp(
  `\\b(?:(?:a|${BELOW_TEN}) hundred(?:(?: and)?[ -](?:${BELOW_HUNDRED}))?|${BELOW_HUNDRED})\\b`, 'g',
);

function valueOf(phrase: string): number {
  let value = 0;
  for (const word of phrase.split(/[ -]/)) {
    if (word === 'hundred') value = (value || 1) * 100;
    else if (UNITS.includes(word)) value += UNITS.indexOf(word) + 1;
    else if (TEENS.includes(word)) value += TEENS.indexOf(word) + 10;
    else if (TENS.includes(word)) value += (TENS.indexOf(word) + 2) * 10;
  }
  return value;
}

const numbersToDigits = (text: string): string =>
  text
    // "One" standing for a ball isn't a number.
    .replace(/\b(that|this|the|which|each) one\b(?![ -](?:runs?|byes?|legbyes?|extras?|wides?|wickets?)\b)/g, '$1 ball')
    .replace(/\ba couple of runs\b/g, '2 runs')
    .replace(/\ba couple\b/g, '2')
    .replace(/\b(?:no|without a|without any|zero|nil|nought) runs?\b(?! out)/g, '0 run')
    .replace(/\b(?:scoreless|runless|nothing)\b/g, '0 run')
    .replace(/\b(?:zero|nil|nought)\b/g, '0')
    .replace(/\bsingle\b/g, '1')
    .replace(new RegExp(`\\b(?:${ORDINAL_WORDS.join('|')})\\b`, 'g'), (word) => `#${ORDINAL_WORDS.indexOf(word) + 1}`)
    .replace(NUMBER_IN_WORDS, (phrase) => String(valueOf(phrase)));

/** Uses up each number in the line by what it stands for. Any left over must be this ball's runs. */
function checkNumbers(text: string, ball: BallFacts, { mark }: Named): void {
  const { over, score, wickets, target, result, dismissal, extrasType, batterRuns, extras } = ball;
  const runs = batterRuns + extras;
  let rest = text;
  const use = (pattern: RegExp, isRight: (...numbers: number[]) => boolean, leave = '~') => {
    rest = rest.replace(pattern, (found, ...groups) => {
      const numbers = groups.slice(0, groups.findIndex((group) => typeof group === 'number'))
        .filter((group) => group !== undefined).map(Number);
      if (!isRight(...numbers)) reject('wrong_number', found.trim());
      return leave;
    });
  };
  const isBall = (n: number) => n === ball.ball;
  const isOver = (n: number) => n === over;
  const isOverDone = (n: number) => n === over && ball.ball === 6 && ball.legalBall;

  use(/\bby (\d+) (?:runs?|wickets?)\b/g, () => {
    const margin = /by \d+ (?:run|wicket)s?/.exec(rest)![0];
    return result !== null && result.replace(/s$/, '').endsWith(margin.replace(/s$/, ''));
  });
  // Not "hits 4 for 45/3". "45/3", "45-3", "45 for 3", "45 for the loss of 3", "45 without loss"
  use(/\b(\d+) ?(?:\/|-| for )(?: ?the loss of )? ?(\d+)\b(?!\/)(?:[ -](?:wickets?|down)\b)?/g, (a, b) => a === score && b === wickets);
  use(/\b(\d+) (?:for no|without) loss\b/g, (n) => n === score && wickets === 0);
  // Either way of counting: 12.6 and 13.0 both follow the last ball of over 13.
  use(/(?:\bovers? )?\b(\d+)\.(\d+)\b(?: overs?\b)?/g, (whole, part) =>
    (whole === over - 1 && part === ball.ball) || (isOverDone(over) && whole === over && part === 0));
  use(/#(\d+) (?:legal )?(?:ball|delivery)\b/g, isBall);
  use(/#(\d+) over\b/g, isOver);
  use(/#(\d+) wicket\b/g, (n) => dismissal !== null && n === wickets, '~ wicket');
  use(/#(\d+) innings\b/g, (n) => n === (target === null ? 1 : 2));
  const ordinal = /#\d+/.exec(rest);
  if (ordinal) reject('history', ordinal[0].slice(1));
  use(/\bover (?:number )?(\d+)\b/g, isOver);
  use(/\b(?:ball|delivery) (?:number )?(\d+)\b/g, isBall);
  use(/\b(\d+) overs?\b/g, isOverDone);
  use(/\b(?:target|chase|chasing|pursuit)(?: (?:of|is|was|at|stands at|remains|stays|stays at|set at|a target of))*[ :]+(\d+)\b/g, (n) => n === target);
  use(/\b(\d+)(?:[ -]run)? (?:target|chase)\b/g, (n) => n === target);
  use(/\b(\d+) (?:to win|more|balls?|deliver(?:y|ies))\b/g, () => false);
  // What one player has made or taken in the innings isn't known.
  use(/§[a-e] (?:now )?(?:has|have|is on) (\d+)\b/g, () => false);
  use(/§[a-e] (?:takes|gets|picks up) (\d+) wickets?\b|\b(\d+) wickets (?:for|to) §/g, () => false);
  use(/\b(\d+) (?:wickets?(?: are| is)? (?:down|lost|gone|fallen)|down)\b/g, (n) => n === wickets);
  use(/\b([02-9]|10) wickets\b/g, (n) => n === wickets);
  // A batter's own score isn't known.
  use(/§[a-e] (?:is |now |moves? |goes |stands )*(?:on|at|to|reaches|now) (\d+)\b/g, () => false);
  use(/\b(?:score|total)(?: (?:is|now|at|to|of|on|stands|moves?|reaches|goes|stays|remains|becomes))*[ :]+(\d+)\b(?: runs?\b)?/g, (n) => n === score);
  use(/\b(?:it|them|~) (?:(?:is|now) )?(?:to|at|on) (\d+)\b(?: runs?\b)?/g, (n) => n === score);
  use(/\b(?:at|to|reach|reaches|reached) (\d+)\b(?: runs?\b)?/g, (n) => n === score);
  use(/\b(\d+)[ -](?:legbyes?|byes?|extras?|wides?|noballs?)\b(?:[ -]runs?\b)?/g, (n) => n === extras, '~r');
  use(/\b(\d+)[ -]runs?\b/g, (n) => n === runs || (n > 6 && n === score), '~r');

  // Now only a bare number is left, such as "for 4", "takes 1" or "165".
  const namesExtra = EXTRA_WORD.test(text);
  if (/§[a-e](?: [a-z]+){1,2} (?:[7-9]|\d\d+)\b|\b(?:[7-9]|\d\d+) (?:for|to|by) §/.test(rest)) reject('wrong_number', "a player's own score");
  const inFacts = [runs, score, wickets, over, ball.ball, target];
  rest = rest.replace(/\d+/g, (found) => {
    const n = Number(found);
    if (n === runs && dismissal === null) {
      return extrasType === null || namesExtra ? '~r' : reject('wrong_event', 'runs without naming the extra');
    }
    if (n > 6 && (n === score || n === target)) return '~';
    // On its own, a 4 or a 6 is an event, and so is a number that belongs to something else.
    return reject(n === 4 || n === 6 || inFacts.includes(n) ? 'wrong_event' : 'wrong_number', found);
  });

  if (/\b(?:dozen|half|double|couple|singles|hundred)\b/.test(rest)) reject('wrong_number', 'a number in words');
  if (/~r and (?:a |~ )?~r/.test(rest)) reject('wrong_number', 'the runs twice');
  if (/~r (?:is |are )?(?:for|to) (§[a-e])/.test(rest) && extrasType === null && runs > 0) {
    if (/~r (?:is |are )?(?:for|to) (§[a-e])/.exec(rest)![1] !== mark(ball.striker)) reject('wrong_event', 'runs for another player');
  }
}

// ---- Events, and who did them

const EXTRA_WORD = /\b(?:wides?|noball|legbyes?|byes?|extras?)\b/;

function checkEvents(text: string, ball: BallFacts, { mark }: Named): void {
  const { dismissal, extrasType, batterRuns, extras, freeHit, result } = ball;
  const runs = batterRuns + extras;
  const bowler = mark(ball.bowler);
  const striker = mark(ball.striker);
  const nonStriker = mark(ball.nonStriker);
  const has = (pattern: RegExp) => pattern.test(text);
  const wrong = (detail: string): never => reject('wrong_event', detail);

  // Extras
  if (has(/\bwides?\b/) && extrasType !== 'wide') wrong('wide');
  if (has(/\bnoball\b/) && extrasType !== 'no_ball') wrong('no-ball');
  if (has(/\blegbyes?\b/) && extrasType !== 'leg_bye') wrong('leg-bye');
  if (has(/\bbyes?\b/) && extrasType !== 'bye') wrong('bye');
  if (has(/\bextras?\b/) && extrasType === null) wrong('extra');
  if (has(/\bfreehit\b/) && !freeHit) wrong('free hit');
  const namesExtra = EXTRA_WORD.test(text);
  if (extrasType !== null) {
    if (!namesExtra && has(/(?<![\d./-])[1-9]\d*(?:[ -]runs?\b)|\b(?:for|takes?|gets?) [1-9]\b/)) wrong('runs without naming the extra');
    if (has(new RegExp(`${striker} (?:hits?|scores?|makes?|adds?|collects?|earns?)\\b`))) wrong('extras credited to the batter');
  }

  // Runs
  if (has(/\bboundary\b/) && batterRuns !== 4 && batterRuns !== 6) wrong('boundary');
  if (has(/\bmaximum\b/) && batterRuns !== 6) wrong('maximum');
  if (has(/\bdot\b|(?<![\d./-])0 run\b/) && runs !== 0) wrong('no run');

  if (runs === 0 && has(/(?<!\d[ -])\bruns?\b/)) wrong('runs');
  if (batterRuns === 0 && has(new RegExp(`${striker} (?:scores?|adds?|collects?|earns?|hits?)\\b(?! 0)`))) wrong('runs');
  // Apart from "no run", which is "0 run" by now, only these denials can be checked.
  const denial = /\b(?:no|not|without)\b(?! out\b| wickets?\b| loss\b| a wicket\b| any wickets?\b)/.exec(text);
  if (denial) wrong(denial[0]);
  if (has(/\bno out\b/)) wrong('no out');

  checkWicket(text, ball, mark, wrong);

  if (result === null) {
    const claim = /\b(?:wins?|won|winning|victory|tied?|seals?|sealed|match|all out|loses?)\b/.exec(text);
    if (claim) wrong(claim[0]);
    if (has(/\bend of the innings\b|\bends? the innings\b|\binnings (?:is |comes to an )?(?:over|end|ends|ended|complete|completed)\b/)) wrong('end of the innings');
  } else if (result.includes('tied') ? has(/\b(?:wins?|won|winning|victory)\b/) : has(/\btied?\b/)) wrong('result');
  if (has(/\ball out\b/) && ball.wickets !== 10) wrong('all out');
  if (has(/\bloses?\b/)) wrong('loses');
  if (has(/\bend(?:s|ed)?(?: of)? (?:the )?over\b|\bcompletes? (?:the )?over\b|\bover(?: \d+)? (?:is over|is complete|ends|ended)\b/) && !(ball.ball === 6 && ball.legalBall)) wrong('end of the over');
  if (has(/\bchas(?:e|ing)\b|\btarget\b/) && ball.target === null) wrong('target');

  // Who did what
  const must = (pattern: string, allowed: string[], detail: string) => {
    for (const [, who] of text.matchAll(new RegExp(pattern, 'g'))) if (!allowed.includes(who!)) wrong(detail);
  };
  must('(§[a-e]) (?:bowls |delivers )?to §[a-e]', [bowler], 'the wrong bowler');
  must(`${bowler} (?:bowls |delivers )?to (§[a-e])`, [striker], 'the wrong batter');
  must('\\b(?:wide|noball) by (§[a-e])', [bowler], 'the wrong bowler');
  // "Ames to Boll concedes a wide" is about Ames.
  must('(?<!§[a-e] to )(§[a-e]) (?:bowls|delivers|concedes|gives|sends)\\b', [bowler], 'the wrong bowler');
  must('\\b(?:from|off|bowler|bowled by) (§[a-e])', [bowler], 'the wrong bowler');
  must('(§[a-e]) (?:faces|hits|scores|makes|adds|collects|earns|finds)\\b', [striker], 'the wrong batter');
  must('\\b(?:striker) (§[a-e])', [striker], 'the wrong batter');
  must('\\bnonstriker (§[a-e])', [nonStriker], 'the wrong batter');
  must('\\bbatters? (§[a-e])', [striker, nonStriker], 'the wrong batter');
if (runs > 0) {
    must('\\b(?:boundary|maximum|(?<![\\d./-])[1-9](?: runs?)?) (?:by|for) (§[a-e])', extrasType === null ? [striker] : [], 'runs for the wrong player');
  }
  // Not "Ames to Boll and Boll hits four".
  for (const [, one, two] of text.matchAll(/(?<!\bto )(§[a-e]) and (§[a-e])/g)) {
    if (dismissal === null && (one === two || ![one, two].every((who) => who === striker || who === nonStriker))) wrong('the wrong pair');
  }
  const canRun = extrasType !== 'wide' && extrasType !== 'no_ball';
  if (dismissal === null && !canRun) must('(§[a-e]) runs?\\b', [], 'batters who did not run');
  if (dismissal === null) must('(§[a-e]) (?:takes|gets|picks up|runs)\\b', extrasType === null ? [striker] : [striker, nonStriker], 'the wrong batter');
}

function checkWicket(
  text: string,
  { dismissal, bowler }: BallFacts,
  mark: Named['mark'],
  wrong: (detail: string) => never,
): void {
  // Neither of these is a claim that someone is out.
  const claims = text
    .replace(/\b(?:ball|delivery|wide|noball|dot|run|over|freehit),? (?:is |was )?bowled by (?=§)/g, 'from ')
    .replace(/\b\d+ (?:wickets?(?: are| is)? (?:down|lost|gone|fallen)|wickets)\b|\b(?:for|by) \d+ wickets?\b|\ball out\b/g, '~');
  const denies = /\bnot out\b|\b(?:no|without a|without any) wickets?\b/g;
  const leaves = /§[a-e] (?:goes|has to go)\b(?! (?:for|to)\b)/;
  if (dismissal === null) {
    if (leaves.test(claims)) wrong('goes');
    const claim = /\b(?:out|runout|wickets?|dismiss\w*|depart\w*|gone|falls?|fell|fallen|lbw|stump\w+|caught|caughtandbowled|catch\w*|bowled)\b/
      .exec(claims.replace(denies, '~'));
    if (claim) {
      // "Bowled" is also just what a bowler did: "Ames bowled to Boll".
      if (claim[0] === 'bowled' && new RegExp(`${mark(bowler)} (?:has )?bowled (?:to|a|the)\\b`).test(claims)) return;
      wrong(claim[0]);
    }
    return;
  }
  if (denies.test(claims)) wrong('not out');
  const { kind } = dismissal;
  const isOwnCatch = kind === 'caught' && dismissal.fielder === bowler;
  const names = (pattern: RegExp) => pattern.test(claims);
  const claimed: [boolean, boolean, string][] = [
    [names(/\brunout\b/), kind === 'run_out', 'run out'],
    [names(/\blbw\b/), kind === 'lbw', 'lbw'],
    [names(/\bstump(?:ed|ing)\b/), kind === 'stumped', 'stumped'],
    [names(/\bcaughtandbowled\b/), isOwnCatch, 'caught and bowled'],
    [names(/\bcaught\b|\bcatch(?:es)?\b/), kind === 'caught', 'caught'],
    [names(/\bbowled\b/), kind === 'bowled', 'bowled'],
  ];
  for (const [isClaimed, isTrue, detail] of claimed) if (isClaimed && !isTrue) wrong(detail);
  if (!names(/\b(?:out|runout|wicket|dismiss\w*|depart\w*|gone|falls?|fell|lbw|stump\w+|caught|caughtandbowled|bowled)\b/)) {
    wrong('the wicket is missing');
  }

  checkWhoIsOut(claims, kind === 'run_out', {
    out: mark(dismissal.playerOut), bowler: mark(bowler), fielder: mark(dismissal.fielder),
  }, wrong);
}

function checkWhoIsOut(
  text: string,
  isRunOut: boolean,
  { out, bowler, fielder }: { out: string; bowler: string; fielder: string },
  wrong: (detail: string) => never,
): void {
  let rest = text;
  const each = (pattern: RegExp, check: (...who: string[]) => boolean, detail: string) => {
    rest = rest.replace(pattern, (_found, ...groups) => {
      if (!check(...(groups.filter((group) => typeof group === 'string' && /^§[a-e]$/.test(group)) as string[]))) wrong(detail);
      return '~';
    });
  };
  // "Ames dismisses Boll", "Ames has Boll", "Ames bowled Boll", then "Boll is out"
  each(/(§[a-e]) (?:has )?(?:stumped|caught|catches|runout) (§[a-e])/g, (who, batter) => who === fielder && batter === out, 'who got whom out');
  each(/(§[a-e]) (?:has )?(?:bowled|bowls|dismisses|dismissed|gets|has) (§[a-e])/g,
    (who, batter) => who === (isRunOut ? fielder : bowler) && batter === out, 'who got whom out');
  each(/(§[a-e])(?:'s wicket|(?:,? (?:is|was|has been|goes|has to go))*,? (?:out|runout|dismissed|departs|departed|gone|goes|falls|fell|lbw|stumped|caughtandbowled|caught|bowled))\b/g,
    (batter) => batter === out, 'the wrong player is out');
  each(/\b(?:wicket of|dismiss(?:es|al of)|removes|out|runout) (?=§)(§[a-e])/g, (batter) => batter === out, 'the wrong player is out');
  each(/\bcatch(?:es)? (?:is |was )?(?:taken )?by (§[a-e])|\b(?:caught|stumped|stumping) by (§[a-e])/g, (who) => who === fielder, 'the wrong fielder');
  each(/(§[a-e]) (?:takes|took|holds|held|completes|with) (?:the |a )?(?:catch|stumping|runout)/g, (who) => who === fielder, 'the wrong fielder');
  each(/\bwicket (?:for|to|goes to) (§[a-e])/g, (who) => who === bowler && !isRunOut, 'the wrong bowler');
  each(/(§[a-e]) (?:takes|gets|picks up|earns|has|claims) (?:the |a |~ )?wicket/g, (who) => who === bowler && !isRunOut, 'the wrong bowler');
}
