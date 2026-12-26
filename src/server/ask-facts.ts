// Works out the answers to "Ask the match" from the current match's stored balls, and writes
// them with fixed templates (SPEC 3.7 and 3.11). Nothing here comes from Gemini.

import type pg from 'pg';
import { BALLS_PER_OVER, formatOvers, OVERS_PER_INNINGS } from '../shared/rules.js';
import { addBall, newScoreboard, runRate, type Scoreboard } from '../shared/scoreboard.js';
import type { Ball, Match, MatchId } from '../shared/types.js';
import { toNumber } from './db.js';
import { battingTeam } from './match.js';

export type AskBall = Pick<
  Ball,
  'innings' | 'over' | 'runs' | 'batterRuns' | 'extrasType' | 'legalBall' | 'striker' | 'nonStriker' | 'bowler' | 'wicket' | 'dismissal'
>;

/** The current match at one moment. */
export interface AskMatch {
  /** The side that bats first, then the other. */
  teams: readonly [string, string];
  isCompleted: boolean;
  /** The last ball of the match centre, which may belong to the match before. */
  asOfSeq: number;
  balls: readonly AskBall[];
}

export type Innings = 1 | 2;

export type MatchQuery =
  | { query: 'score' | 'run_rate' | 'top_scorer' | 'best_bowler' | 'last_wicket'; innings: Innings | null }
  | { query: 'target' }
  | { query: 'player_figures'; player: string; innings: Innings | null }
  | { query: 'over_runs'; over: number; innings: Innings | null };

export type Answer = { refused: false; text: string } | { refused: true; reason: string };

/** One statement, so the score and the balls always belong together. Null before the first match. */
export async function readAskMatch(pool: pg.Pool, id: MatchId): Promise<AskMatch | null> {
  const { rows } = await pool.query(
    `SELECT m.status, m.last_seq, c.team1, c.team2, c.toss_winner, c.toss_decision, b.seq, b.innings, b.over_no, b.runs,
       b.batter_runs, b.extras_type, b.legal_ball, b.striker, b.non_striker, b.bowler, b.wicket_kind, b.player_out, b.fielder
     FROM matches m
     JOIN match_cycles c ON c.match_id = m.id AND c.cycle_no = m.cycle_no
     LEFT JOIN balls b ON b.match_id = m.id AND b.seq >= c.first_seq
     WHERE m.id = $1
     ORDER BY b.seq`,
    [id],
  );
  const first = rows[0];
  if (!first) return null;
  const toss = { team1: first.team1, team2: first.team2, tossWinner: first.toss_winner, tossDecision: first.toss_decision };
  return {
    teams: [battingTeam(toss, 1), battingTeam(toss, 2)],
    isCompleted: (first.status as Match['status']) === 'completed',
    asOfSeq: toNumber(first.last_seq),
    balls: rows.filter((row) => row.seq !== null).map((row) => ({
      innings: row.innings, over: row.over_no, runs: row.runs, batterRuns: row.batter_runs, extrasType: row.extras_type,
      legalBall: row.legal_ball, striker: row.striker, nonStriker: row.non_striker, bowler: row.bowler,
      wicket: row.wicket_kind !== null,
      dismissal: row.wicket_kind ? { kind: row.wicket_kind, playerOut: row.player_out, fielder: row.fielder } : null,
    })),
  };
}

// ---- Counting

const boardOf = (balls: readonly AskBall[]): Scoreboard => balls.reduce(addBall, newScoreboard());

interface Batting {
  player: string;
  innings: Innings;
  runs: number;
  balls: number;
  out: AskBall | null;
}

interface Bowling {
  player: string;
  innings: Innings;
  wickets: number;
  runs: number;
  legalBalls: number;
}

/** Everyone who has been at the crease for a ball, in batting order. A player bats in one innings only. */
function battingOf(balls: readonly AskBall[]): Batting[] {
  const all = new Map<string, Batting>();
  for (const ball of balls) {
    for (const player of [ball.striker, ball.nonStriker]) {
      if (!all.has(player)) all.set(player, { player, innings: ball.innings, runs: 0, balls: 0, out: null });
    }
    const striker = all.get(ball.striker)!;
    striker.runs += ball.batterRuns;
    // A no-ball is faced, but a wide isn't.
    if (ball.extrasType !== 'wide') striker.balls++;
    if (ball.dismissal) all.get(ball.dismissal.playerOut)!.out = ball;
  }
  return [...all.values()];
}

function bowlingOf(balls: readonly AskBall[]): Bowling[] {
  const all = new Map<string, Bowling>();
  for (const { bowler: player, innings, runs, extrasType, legalBall, dismissal } of balls) {
    const figures = all.get(player) ?? { player, innings, wickets: 0, runs: 0, legalBalls: 0 };
    all.set(player, figures);
    if (extrasType !== 'bye' && extrasType !== 'leg_bye') figures.runs += runs;
    if (dismissal && dismissal.kind !== 'run_out') figures.wickets++;
    if (legalBall) figures.legalBalls++;
  }
  return [...all.values()];
}

// ---- Words

const NAMES = { 1: 'first innings', 2: 'second innings' } as const;
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
const list = new Intl.ListFormat('en-GB', { type: 'conjunction' });
const say = (text: string): Answer => ({ refused: false, text });
const refuse = (reason: string): Answer => ({ refused: true, reason });

function howOut({ bowler, dismissal }: AskBall): string {
  const { kind, fielder } = dismissal!;
  switch (kind) {
    case 'bowled': return `bowled by ${bowler}`;
    case 'lbw': return `lbw to ${bowler}`;
    case 'caught':
      if (fielder === bowler) return `caught and bowled by ${bowler}`;
      return fielder ? `caught by ${fielder} off ${bowler}` : `caught off ${bowler}`;
    case 'stumped': return fielder ? `stumped by ${fielder} off ${bowler}` : `stumped off ${bowler}`;
    case 'run_out': return fielder ? `run out by ${fielder}` : 'run out';
  }
}

// ---- Answers

export function answerFrom(match: AskMatch, wanted: MatchQuery): Answer {
  const { teams, balls, isCompleted } = match;
  const now = boardOf(balls);
  const asked = 'innings' in wanted ? wanted.innings : null;
  if (asked === 2 && now.innings === 1) return refuse('The second innings hasn’t started yet.');
  const isOver = (innings: Innings) => isCompleted || innings < now.innings;
  const inInnings = (innings: Innings) => balls.filter((ball) => ball.innings === innings);
  /** Without an innings, the whole match. */
  const chosen = asked ? inInnings(asked) : balls;
  const where = asked ? `in the ${NAMES[asked]}` : 'in this match';
  /** For the queries about one innings. */
  const innings = asked ?? now.innings;
  const total = (() => {
    const all = inInnings(innings);
    const legalBalls = all.filter((ball) => ball.legalBall).length;
    const score = all.reduce((sum, ball) => sum + ball.runs, 0);
    return { score, legalBalls, text: `${score}/${all.filter((ball) => ball.wicket).length}`, overs: `${formatOvers(legalBalls)} overs` };
  })();
  const batters = teams[innings - 1]!;
  const teamOf = (one: Batting | Bowling) => ('balls' in one ? teams[one.innings - 1]! : teams[2 - one.innings]!);

  switch (wanted.query) {
    case 'score': {
      if (isOver(innings)) return say(`${batters} made ${total.text} in ${total.overs} in the ${NAMES[innings]}.`);
      const chase = innings === 2 ? ` They are chasing ${now.target}.` : '';
      return say(`${batters} are ${total.text} after ${total.overs} in the ${NAMES[innings]}.${chase}`);
    }

    case 'run_rate': {
      const rate = runRate(total.score, total.legalBalls).toFixed(2);
      return say(`${batters} ${isOver(innings) ? 'scored' : 'are scoring'} at ${rate} runs an over in the ${NAMES[innings]}: ${total.text} in ${total.overs}.`);
    }

    case 'target': {
      if (now.target === null) return refuse('There is no target until the first innings ends.');
      const chasing = teams[1];
      const so = `${now.score}/${now.wickets}`;
      if (isCompleted) return say(`The target was ${now.target}. ${chasing} made ${so} in the second innings.`);
      const left = OVERS_PER_INNINGS * BALLS_PER_OVER - now.legalBalls;
      return say(
        `The target is ${now.target}. ${chasing} are ${so} in the second innings, so they need ${count(now.target - now.score, 'more run')} from ${count(left, 'ball')}.`,
      );
    }

    case 'top_scorer': {
      const all = battingOf(chosen);
      const most = Math.max(0, ...all.map(({ runs }) => runs));
      if (most === 0) return refuse(`Nobody has scored a run off the bat ${where} yet.`);
      const best = all.filter(({ runs }) => runs === most);
      const [one] = best;
      if (best.length === 1) {
        return say(`The top scorer ${where} is ${one!.player}, with ${count(most, 'run')} off ${count(one!.balls, 'ball')} for ${teamOf(one!)} in the ${NAMES[one!.innings]}.`);
      }
      const each = best.map((each) => `${each.player} (${teamOf(each)}, ${NAMES[each.innings]}, ${count(each.balls, 'ball')})`);
      return say(`There is a tie for top scorer ${where}, on ${count(most, 'run')}: ${list.format(each)}.`);
    }

    case 'best_bowler': {
      // Most wickets, then fewest runs.
      const all = bowlingOf(chosen).sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
      const [one] = all;
      if (!one || one.wickets === 0) return refuse(`No bowler has taken a wicket ${where} yet.`);
      const best = all.filter(({ wickets, runs }) => wickets === one.wickets && runs === one.runs);
      const figures = `${one.wickets}/${one.runs}`;
      if (best.length === 1) {
        return say(`The best bowler ${where} is ${one.player}, with ${figures} in ${formatOvers(one.legalBalls)} overs for ${teamOf(one)} in the ${NAMES[one.innings]}.`);
      }
      const each = best.map((each) => `${each.player} (${teamOf(each)}, ${NAMES[each.innings]}, ${formatOvers(each.legalBalls)} overs)`);
      return say(`There is a tie for best bowler ${where}, on ${figures}: ${list.format(each)}.`);
    }

    case 'last_wicket': {
      const last = chosen.filter((ball) => ball.wicket).at(-1);
      if (!last) return refuse(`No wicket has fallen ${where} yet.`);
      const before = balls.slice(0, balls.indexOf(last) + 1).filter((ball) => ball.innings === last.innings);
      const score = `${before.reduce((sum, ball) => sum + ball.runs, 0)}/${before.filter((ball) => ball.wicket).length}`;
      return say(
        `The last wicket ${where} was ${last.dismissal!.playerOut} of ${teams[last.innings - 1]}, ${howOut(last)}, in over ${last.over} of the ${NAMES[last.innings]}. That made it ${score}.`,
      );
    }

    case 'player_figures': {
      const { player } = wanted;
      const batting = battingOf(chosen).find((each) => each.player === player);
      const bowling = bowlingOf(chosen).find((each) => each.player === player);
      if (!batting && !bowling) return refuse(`${player} hasn’t faced or bowled a ball ${where} yet.`);
      const parts = [
        batting && `${count(batting.runs, 'run')} off ${count(batting.balls, 'ball')} in the ${NAMES[batting.innings]}, ${batting.out ? howOut(batting.out) : 'not out'}`,
        bowling && `${bowling.wickets}/${bowling.runs} in ${formatOvers(bowling.legalBalls)} overs, bowling in the ${NAMES[bowling.innings]}`,
      ].filter(Boolean);
      return say(`${player} (${teamOf((batting ?? bowling)!)}): ${parts.join('; ')}.`);
    }

    case 'over_runs': {
      const { over } = wanted;
      const name = `over ${over} of the ${NAMES[innings]}`;
      const all = inInnings(innings).filter((ball) => ball.over === over);
      if (all.length === 0) {
        const other = asked === null && innings === 2 ? ' For the other one, add “in the first innings”.' : '';
        return refuse(`${name[0]!.toUpperCase()}${name.slice(1)} ${isOver(innings) ? 'wasn’t' : 'hasn’t been'} bowled${isOver(innings) ? '' : ' yet'}.${other}`);
      }
      const runs = count(all.reduce((sum, ball) => sum + ball.runs, 0), 'run');
      const isFinished = isOver(innings) || all.filter((ball) => ball.legalBall).length === BALLS_PER_OVER;
      return say(isFinished ? `${batters} scored ${runs} in ${name}.` : `${batters} have scored ${runs} so far in ${name}.`);
    }
  }
}
