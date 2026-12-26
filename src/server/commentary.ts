// Asks Gemini for commentary, many balls in one request, and matches each line to its own ball.
// Rules: SPEC 3.11.

import type { Scoreboard } from '../shared/scoreboard.js';
import type { Ai, AiReply, Question } from './ai.js';
import { checkLine, lineKey, MAX_LINE_LENGTH, surname, type BallFacts, type Rejection } from './commentary-check.js';

/** `after` is the innings' score just after this ball, before a finished innings is closed. */
export const factsOf = (
  ball: Omit<BallFacts, 'score' | 'wickets' | 'target'>,
  after: Pick<Scoreboard, 'score' | 'wickets' | 'target'>,
): BallFacts => ({
  over: ball.over,
  ball: ball.ball,
  legalBall: ball.legalBall,
  striker: ball.striker,
  nonStriker: ball.nonStriker,
  bowler: ball.bowler,
  batterRuns: ball.batterRuns,
  extras: ball.extras,
  extrasType: ball.extrasType,
  dismissal: ball.dismissal,
  freeHit: ball.freeHit,
  score: after.score,
  wickets: after.wickets,
  target: after.target,
  result: ball.result,
});

const INSTRUCTIONS = `You write ball-by-ball cricket commentary.

The user turn is a table with one ball in each row. Its columns, separated by |, are: label, over, ball in the over, bowler "to" batter facing, what happened, score after the ball as runs/wickets, the batter who was not facing, target, result. The last two are there only if they exist.

Answer with a JSON array of strings, exactly one for every row, in the same order. Each string is the row's label copied exactly, then |, then one line of commentary for that row. For example: "7k|Ames to Boll, no run from ball 4, and it stays 52/1."

Each line:
- is one plain English sentence or phrase of at most ${MAX_LINE_LENGTH - 10} characters, without emojis or formatting
- starts with the row's bowler "to" batter, copied exactly from that row, and a comma. The batter changes often, and not always when you expect it, so never work out who is facing
- then says what happened, in varied words, such as "Boll takes 1 run", "and Boll hits four", "a wide, 1 extra", "a no-ball adds 1 extra", "2 leg-byes are added", "Boll is out, caught by Cole", "Dunn is run out by Cole" or "a dot ball"
- includes the score. If there was no run, it also includes the ball, as in "ball 4". This keeps every line different
- uses only what its own row says. Use plain verbs, such as bowls, faces, takes, scores, hits, concedes
- for a wicket, says who is out and how
- for a wide, no-ball, byes or leg-byes, names that extra and never credits its runs to the batter

Never write:
- a number that isn't in the row, or any sum, such as runs still needed or a batter's own score
- the kind of delivery, the shot, where the ball went, a fielding position, speed, effort or quality
- anything about the crowd, the mood or the umpire, or about a team, unless the row has a result
- anything about other balls: no "again", "another", "first", "still", "keeps", "partnership" or "in a row"
- he, she, his or her
- the over and ball as a decimal

Never write the same line twice.`;

const SCHEMA = { type: 'array', items: { type: 'string' } };

const LETTERS = 'abcdefghjkmnpqrstuvwxyz';
/**
 * The place in the batch and a letter, such as "17k". Someone counting rows can't guess the
 * letter, so a line that has slipped to another row has a label that doesn't exist.
 */
export const labelOf = (index: number): string =>
  `${index + 1}${LETTERS[(index * index * 7 + index * 3 + 5) % LETTERS.length]}`;

function whatHappened({ dismissal, extrasType, extras, batterRuns, bowler }: BallFacts): string {
  if (dismissal) {
    const { kind, playerOut, fielder } = dismissal;
    const out = `OUT ${surname(playerOut)}`;
    const by = fielder === null ? '' : ` by ${surname(fielder)}`;
    if (kind === 'run_out') return `${out}, run out${by}`;
    if (kind === 'caught' && fielder === bowler) return `${out}, caught and bowled`;
    return `${out}, ${kind}${by}`;
  }
  const s = extras === 1 ? '' : 's';
  switch (extrasType) {
    case 'wide':
      return 'wide, 1 extra';
    case 'no_ball':
      return 'no-ball, 1 extra';
    case 'bye':
      return `${extras} bye${s}`;
    case 'leg_bye':
      return `${extras} leg-bye${s}`;
    case null:
      if (batterRuns === 0) return 'no run';
      if (batterRuns === 4) return 'four';
      if (batterRuns === 6) return 'six';
      return `${batterRuns} run${batterRuns === 1 ? '' : 's'}`;
  }
}

/** Surnames alone, to save tokens. A test checks that no two players share one. */
export function tableOf(balls: readonly BallFacts[]): string {
  return balls
    .map((ball, index) => {
      const cells = [
        labelOf(index), ball.over, ball.ball, `${surname(ball.bowler)} to ${surname(ball.striker)}`,
        `${ball.freeHit ? 'free hit, ' : ''}${whatHappened(ball)}`, `${ball.score}/${ball.wickets}`, surname(ball.nonStriker),
      ];
      if (ball.target !== null) cells.push(ball.target);
      if (ball.result !== null) cells.push(ball.result);
      return cells.join('|');
    })
    .join('\n');
}

export type LineResult =
  | { outcome: 'accepted'; line: string }
  | { outcome: 'rejected'; line: string; rejection: Rejection }
  | { outcome: 'missing' };

const oneSet = () => {
  const used = new Set<string>();
  return () => used;
};

export interface Lines {
  /** One for each ball asked about, in the same order. */
  results: LineResult[];
  /** Lines without a label, or with one that wasn't asked about. They are never used. */
  extra: number;
}

/**
 * Finds each ball's line by its label alone, never by its place in the answer. A label used
 * more than once could mean any of its lines, so none of them is used.
 */
export function readLines(
  answer: unknown,
  balls: readonly BallFacts[],
  /** The lineKeys that this ball's line must not repeat. By default, only the others in this answer. */
  usedFor: (index: number) => Set<string> = oneSet(),
): Lines {
  const byLabel = new Map<string, string[]>(balls.map((_, index) => [labelOf(index), []]));
  let extra = 0;
  for (const entry of Array.isArray(answer) ? answer : []) {
    const [, label = '', line = ''] = (typeof entry === 'string' && /^\s*(\w+)\s*\|([^]*)$/.exec(entry)) || [];
    const lines = byLabel.get(label);
    if (lines) lines.push(line);
    else extra += 1;
  }
  const results = balls.map((ball, index): LineResult => {
    const [line, second] = byLabel.get(labelOf(index))!;
    if (line === undefined) return { outcome: 'missing' };
    if (second !== undefined) {
      return { outcome: 'rejected', line, rejection: { reason: 'repeated_label', detail: labelOf(index) } };
    }
    const used = usedFor(index);
    const rejection = checkLine(line, ball, used);
    if (rejection) return { outcome: 'rejected', line, rejection };
    used.add(lineKey(line));
    return { outcome: 'accepted', line: line.trim() };
  });
  return { results, extra };
}

/** Gemini's limit for one answer. */
export const MAX_ANSWER_TOKENS = 65_536;
/** A line of 100 characters and its label take about 35. */
const TOKENS_PER_LINE = 60;

export async function askForLines(
  ai: Ai,
  balls: readonly BallFacts[],
  timeoutMs: number,
  { usedFor, ...more }: Pick<Question, 'confirm' | 'signal'> & { usedFor?(index: number): Set<string> } = {},
): Promise<{ lines: Lines; reply: AiReply }> {
  const reply = await ai.ask({
    feature: 'commentary',
    instructions: INSTRUCTIONS,
    input: tableOf(balls),
    schema: SCHEMA,
    timeoutMs,
    maxOutputTokens: Math.min(MAX_ANSWER_TOKENS, 512 + TOKENS_PER_LINE * balls.length),
    ...more,
  });
  return { lines: readLines(reply.outcome === 'answered' ? reply.answer : [], balls, usedFor), reply };
}
