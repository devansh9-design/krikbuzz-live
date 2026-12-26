// Reads a question's own words: what it names, and whether it is off the list. Used to check
// Gemini's choice, and to choose without Gemini. When it isn't sure, it refuses (SPEC 3.11).

import { OVERS_PER_INNINGS } from '../shared/rules.js';
import type { AskMatch, Innings, MatchQuery } from './ask-facts.js';
import { squadOf } from './squads.js';

export const QUERIES = [
  'score', 'run_rate', 'target', 'top_scorer', 'best_bowler', 'last_wicket', 'player_figures', 'over_runs',
] as const satisfies readonly MatchQuery['query'][];
export type Query = (typeof QUERIES)[number];

/** What Gemini or the keywords picked. Not checked yet. */
export interface Choice {
  query: Query;
  player?: unknown;
  over?: unknown;
  innings?: unknown;
}

export interface Named {
  /** The question in plain words, with numbers as digits. */
  text: string;
  /** What is left of it without the names, over and innings below. */
  rest: string;
  innings: Innings | null;
  overs: number[];
  /** Numbers that belong to nothing known. */
  otherNumbers: number[];
  players: string[];
  teams: string[];
}

export const OFF_LIST = 'I can only answer questions about this match’s score and figures, not predictions, opinions or anything else.';
const NO_PLAYER = 'I can’t find that player in this match. Use a name as the commentary shows it, and ask about one player at a time.';
const WHICH_OVER = `Say which over by its number, from 1 to ${OVERS_PER_INNINGS}.`;

const NUMBERS = new Map<string, number>(
  [
    'first pehli pehle', 'two second dusri doosri', 'three third', 'four fourth', 'five fifth', 'six sixth', 'seven seventh',
    'eight eighth', 'nine ninth', 'ten tenth', 'eleven eleventh', 'twelve twelfth', 'thirteen thirteenth', 'fourteen fourteenth',
    'fifteen fifteenth', 'sixteen sixteenth', 'seventeen seventeenth', 'eighteen eighteenth', 'nineteen nineteenth', 'twenty twentieth',
  ].flatMap((words, index) => words.split(' ').map((word): [string, number] => [word, index + 1])),
);

const tokensOf = (text: string): string[] =>
  text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[०-९]/g, (digit) => String(digit.charCodeAt(0) - 0x966))
    .replace(/['’‘`]s(?![\p{L}\p{N}])/gu, '')
    .replace(/['’‘`]/g, '')
    .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

/** Letters to add, remove or change to turn one word into the other. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, n) => n);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length]!;
}

/** Longer names may have more mistakes. "Virat" must never become "Varun". */
const mistakesAllowed = (part: string) => (part.length >= 8 ? 2 : part.length >= 5 ? 1 : 0);

/** The names that this word is closest to: none, one, or several if it can't tell. */
export function namesLike(word: string, names: readonly string[]): string[] {
  let best = Infinity;
  let found: string[] = [];
  for (const name of names) {
    const near = tokensOf(name).map((part) => ({ part, away: distance(word, part) })).filter(({ part, away }) => away <= mistakesAllowed(part));
    const away = Math.min(Infinity, ...near.map((each) => each.away));
    if (away > best || away === Infinity) continue;
    if (away < best) found = [];
    best = away;
    found.push(name);
  }
  return found;
}

export const playersOf = (teams: readonly string[]): string[] => teams.flatMap((team) => squadOf(team).players.map(({ name }) => name));

export function readQuestion(question: string, teams: readonly string[]): Named {
  const names = [...teams, ...playersOf(teams)];
  const people = new Set<string>();
  const words = tokensOf(question).filter((word) => {
    if (NUMBERS.has(word)) return true;
    const like = namesLike(word, names);
    for (const name of like) people.add(name);
    return like.length === 0;
  });
  const asDigits = (word: string) => String(NUMBERS.get(word) ?? /^(\d+)(?:st|nd|rd|th)$/.exec(word)?.[1] ?? word);
  const plain = (all: string[]) => all.map(asDigits).join(' ').replace(/\b(over|innings?) one\b/g, '$1 1');

  let rest = plain(words);
  const take = (pattern: RegExp): number[] => {
    const found: number[] = [];
    rest = rest.replace(pattern, (_all, before?: string, after?: string) => {
      found.push(Number(before ?? after));
      return ' ';
    });
    return [...new Set(found)];
  };
  const innings = take(/\b(?:([12]) (?:innings?|inings?|paa?ri)|(?:innings?|inings?|paa?ri) ([12]))\b/g);
  const overs = take(/\b(?:over (?:no |number )?(\d+)|(\d+) over)\b/g);
  return {
    text: plain(tokensOf(question)),
    rest: rest.replace(/ +/g, ' ').trim(),
    innings: innings.length === 1 ? (innings[0] as Innings) : null,
    overs,
    otherNumbers: (rest.match(/\b\d+\b/g) ?? []).map(Number),
    players: [...people].filter((name) => !teams.includes(name)),
    teams: [...people].filter((name) => teams.includes(name)),
  };
}

// ---- Checking a choice

/** Predictions, opinions, other matches, and a rate that isn't on the list. */
const NOT_ANSWERED = new RegExp(
  String.raw`\b(?:will|wholl|theyll|itll|gonna|going to|predict\w*|forecast|winner|winning|who (?:is |are )?(?:wins?|won)|` +
  String.raw`(?:can|could|would) (?:\w+ ){1,2}win|chances?|odds|jeet\w*|jit\w*ga|should|better|opinion|you think|` +
  String.raw`yesterday|(?:last|previous|next) (?:match|game|season)|(?:required|asking) (?:run )?rate|rrr)\b|जीत`,
);

/** The query to run, or why the question is refused. It trusts nothing in the choice. */
export function check(choice: Choice, named: Named, match: AskMatch): MatchQuery | string {
  const { query } = choice;
  if (NOT_ANSWERED.test(named.text)) return OFF_LIST;

  if (query === 'player_figures') {
    const [player] = named.players;
    if (named.players.length !== 1 || choice.player !== player) return NO_PLAYER;
    if (named.overs.length > 0) return OFF_LIST;
    return { query, player: player!, innings: inningsOf(choice, named) };
  }

  // Only these have an answer about someone: "Was Teakwell the top scorer?"
  const isAboutPeople = query === 'top_scorer' || query === 'best_bowler' || query === 'last_wicket';
  if (named.players.length > 0 && !isAboutPeople) return OFF_LIST;
  if (query === 'target') return named.overs.length > 0 ? OFF_LIST : { query };

  let innings = inningsOf(choice, named);
  if (named.teams.length === 1) {
    const batsIn = match.teams.indexOf(named.teams[0]!) + 1;
    const theirs = (query === 'best_bowler' ? 3 - batsIn : batsIn) as Innings;
    if (named.innings !== null && named.innings !== theirs) {
      return `${match.teams[named.innings - 1]} bat in the ${named.innings === 1 ? 'first' : 'second'} innings, and ${match.teams[2 - named.innings]} bowl.`;
    }
    innings = theirs;
  }

  if (query === 'over_runs') {
    const candidates = named.overs.length > 0 ? named.overs : named.otherNumbers;
    const [over] = candidates;
    if (candidates.length !== 1 || choice.over !== over || over! < 1 || over! > OVERS_PER_INNINGS) return WHICH_OVER;
    return { query, over: over!, innings };
  }
  // "The score after 5 overs" isn't the score now.
  if (named.overs.length > 0 || named.otherNumbers.length > 0) return OFF_LIST;
  return { query, innings };
}

/** Gemini may name the innings only if the question mentions one in words not known here. */
function inningsOf(choice: Choice, named: Named): Innings | null {
  if (named.innings !== null) return named.innings;
  const isMentioned = /\b(?:innings?|inings?|paa?ri)\b|पारी/.test(named.rest);
  return isMentioned && (choice.innings === 1 || choice.innings === 2) ? choice.innings : null;
}

// ---- Choosing without Gemini

const PHRASES: [Query, RegExp][] = [
  ['run_rate', /\b(?:run rate|runrate|crr)\b/g],
  ['top_scorer', /\b(?:top|highest|leading) (?:run )?(?:scorers?|getter)\b|\b(?:scored |made |got )?(?:the )?most runs\b/g],
  ['best_bowler', /\b(?:best|top|leading) bowlers?\b|\bbest (?:bowling )?figures\b|\bbest bowling\b|\bmost wickets\b|\b(?:top|highest|leading) wicket taker\b/g],
  ['last_wicket', /\b(?:last|latest|most recent) (?:wicket|dismissal)\b|\bout last\b|\blast (?:man |batter |batsman |player )?out\b/g],
  ['target', /\btarget\b|\bneed(?:ed)? to win\b/g],
  ['score', /\b(?:score|scored|scoreboard|total)\b/g],
];
const FILLER = new Set(
  ('a an the is are was were be been has have had do does did what whats which who how many much tell show give me us can could you ' +
    'please pls hey hi now current currently right so far live today at in of on for by from to it its this that their they he she ' +
    'match game team side batting run runs came got took taken went scoring we i know want just ' +
    'kya hai kitna kitne kitni ka ki ke ko abhi me mein bhai batao kaun kisne hua hue bana bane banaye').split(' '),
);
const ABOUT_PLAYER = /\b(?:runs?|score|scored|wickets?|figures|stats|batting|bowling|bowled|doing|faced|conceded)\b/;
const PLAYER_FILLER = new Set('wicket wickets figures stats bowling bowled doing faced balls conceded score scored made'.split(' '));

/** Null unless every word is understood and they fit exactly one query. */
export function chooseByKeywords(named: Named): Choice | null {
  if (named.otherNumbers.length > 0 || named.overs.length > 1 || named.players.length > 1) return null;
  let left = named.rest;
  const found = PHRASES.filter(([, phrase]) => {
    const before = left;
    left = left.replace(phrase, ' ');
    return left !== before;
  }).map(([query]) => query);
  const words = left.split(' ').filter(Boolean);
  const isOnlyScore = found.every((query) => query === 'score');

  const [player] = named.players;
  if (player !== undefined && isOnlyScore) {
    const isKnown = words.every((word) => FILLER.has(word) || PLAYER_FILLER.has(word));
    return isKnown && named.overs.length === 0 && ABOUT_PLAYER.test(named.rest) ? { query: 'player_figures', player } : null;
  }
  if (!words.every((word) => FILLER.has(word))) return null;
  const [over] = named.overs;
  if (over !== undefined) {
    return isOnlyScore && /\b(?:runs?|score|scored)\b/.test(named.rest) ? { query: 'over_runs', over } : null;
  }
  return found.length === 1 ? { query: found[0]! } : null;
}
