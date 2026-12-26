// Turns Cricsheet's IPL files into src/server/calibration.ts. A developer runs it; the server
// never does. Only averages of groups are written: no real match, team or player.
//
//   npm run calibrate            reads cricsheet-data/ipl_json
//   npm run calibrate -- FOLDER

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const {
  ADJUSTED, adjust, BATTING_TYPES, BOWLING_TYPES, ONE_LIMIT, OUTCOMES, phaseOf, PHASES, requiredRate,
  REQUIRED_RATES, WICKETS_IN_HAND, wicketsInHand, within,
} = await import('../dist/server/probabilities.js');
const { SQUADS } = await import('../dist/server/squads.js');

const SEASONS = 3;
const TABLE = new URL('../src/server/calibration.ts', import.meta.url);
/** Fewer players than this wouldn't be a group. */
const SMALLEST_GROUP = 10;
const ROUNDS = 60;

const folder = process.argv[2] ?? 'cricsheet-data/ipl_json';
if (!existsSync(folder)) {
  console.error(`There is no folder ${folder}. Unpack ipl_json.zip from https://cricsheet.org/downloads/ into it.`);
  process.exit(1);
}
const matches = readdirSync(folder)
  .filter((name) => name.endsWith('.json'))
  .map((name) => JSON.parse(readFileSync(join(folder, name), 'utf8')));

checkNames();

// A season is complete once its final has been played.
const seasons = [...new Set(matches.filter(({ info }) => info.event?.stage === 'Final').map(({ info }) => String(info.season)))]
  .sort()
  .slice(-SEASONS);
const played = matches.filter(({ info }) => seasons.includes(String(info.season)));
const used = played.filter(isFull);
console.log(`Seasons ${seasons.join(', ')}: ${used.length} of ${played.length} matches used.`);

const balls = used.flatMap(readBalls);
const battingTypes = groupBatters();
const bowlingTypes = groupBowlers();
for (const ball of balls) {
  ball.batting = battingTypes.get(ball.striker);
  ball.bowling = bowlingTypes.get(ball.bowler);
}

const outcomes = Object.fromEntries(
  PHASES.map((phase) => [phase, shares(OUTCOMES, balls.filter((ball) => ball.phase === phase), (ball) => ball.outcome, (ball) => ball.weight)]),
);
const dismissals = shares(['caught', 'bowled', 'lbw', 'run_out', 'stumped'], balls.filter(({ kind }) => kind), ({ kind }) => kind);
const byeRuns = shares(['1', '2', '4'], balls.filter(({ byes }) => byes), ({ byes }) => byes);
const factors = fitAdjustments();
const bowlerChoice = chooseBowlers();
write();

/** Stops if a fictional player has the surname and first initial of a real one, in any season. */
function checkNames() {
  const plain = (name) => name.normalize('NFD').replace(/[^a-zA-Z -]/g, '').toLowerCase().trim();
  const key = (name) => `${plain(name)[0]} ${plain(name).split(' ').at(-1)}`;
  const real = new Set(
    matches.flatMap(({ info }) => [...Object.values(info.players).flat(), ...Object.keys(info.registry?.people ?? {})]).map(key),
  );
  const fictional = SQUADS.flatMap(({ players }) => players.map(({ name }) => name));
  const found = fictional.filter((name) => real.has(key(name)));
  if (found.length > 0) {
    console.error(`These fictional names match a real player: ${found.join(', ')}. Nothing was written.`);
    process.exit(1);
  }
  console.log(`None of the ${fictional.length} fictional names matches any of ${real.size} real ones in ${matches.length} matches.`);
}

/** Leaves out no-results, DLS and matches that rain shortened without DLS. Ties count, without their super over. */
function isFull({ info, innings }) {
  if (info.outcome.method || info.outcome.result === 'no result') return false;
  const [first, second] = innings.filter((each) => !each.super_over);
  if (!second || second.target?.overs !== 20) return false;
  const all = first.overs.flatMap((over) => over.deliveries);
  return all.filter(isLegal).length >= 120 || all.flatMap(({ wickets }) => wickets ?? []).filter(isOut).length === 10;
}

function isLegal({ extras }) {
  return !extras?.wides && !extras?.noballs;
}
function isOut({ kind }) {
  return kind !== 'retired hurt';
}

/** One entry for each delivery, with the situation before it. */
function readBalls({ innings }) {
  let target = null;
  return innings
    .filter((each) => !each.super_over)
    .flatMap((each) => {
      let score = 0;
      let lost = 0;
      let legal = 0;
      const order = [];
      const read = each.overs.flatMap(({ over, deliveries }) =>
        deliveries.map((delivery) => {
          for (const name of [delivery.batter, delivery.non_striker]) if (!order.includes(name)) order.push(name);
          const phase = phaseOf(over + 1);
          const ball = {
            innings: target === null ? 1 : 2,
            over: `${over}`,
            phase,
            striker: delivery.batter,
            position: order.indexOf(delivery.batter) + 1,
            bowler: delivery.bowler,
            wickets: wicketsInHand(phase, lost),
            // An over may have had more than six balls by mistake.
            required: requiredRate(target, score, Math.max(1, 120 - legal)),
            total: delivery.runs.total,
            extras: delivery.runs.extras,
            out: (delivery.wickets ?? []).filter(isOut).length,
            // The striker's own runs only, as our simulator counts them.
            boundary: !delivery.runs.non_boundary && (delivery.runs.batter === 4 || delivery.runs.batter === 6),
            ...outcomeOf(delivery),
          };
          score += delivery.runs.total;
          lost += ball.out;
          if (isLegal(delivery)) legal += 1;
          return ball;
        }),
      );
      target = score + 1;
      return read;
    });
}

/**
 * The simulator's outcome for a real delivery. It has no wicket with runs, no-ball with runs or
 * second type of extra (SPEC 3.7), so rare deliveries count as the nearest one. The rules are
 * written into the table's header.
 */
function outcomeOf({ runs, extras = {}, wickets = [] }) {
  const KINDS = {
    caught: 'caught', 'caught and bowled': 'caught', bowled: 'bowled', 'hit wicket': 'bowled', lbw: 'lbw',
    'run out': 'run_out', stumped: 'stumped',
  };
  const kind = wickets.map((wicket) => KINDS[wicket.kind]).find(Boolean) ?? null;
  if (kind) return { outcome: 'wicket', weight: 1, kind, byes: null };
  if (extras.noballs) return { outcome: 'no_ball', weight: 1, kind, byes: null };
  if (extras.wides) return { outcome: 'wide', weight: extras.wides, kind, byes: null };
  const byes = extras.byes ?? extras.legbyes;
  if (byes) return { outcome: extras.byes ? 'bye' : 'leg_bye', weight: 1, kind, byes: byes >= 4 ? '4' : byes === 1 ? '1' : '2' };
  return { outcome: String(runs.batter === 5 ? 4 : runs.batter), weight: 1, kind, byes: null };
}

/** The share of each name. */
function shares(names, items, nameOf, weightOf = () => 1) {
  const totals = Object.fromEntries(names.map((name) => [name, 0]));
  let all = 0;
  for (const item of items) {
    totals[nameOf(item)] += weightOf(item);
    all += weightOf(item);
  }
  return Object.fromEntries(names.map((name) => [name, totals[name] / all]));
}

function countBy(items, keyOf) {
  const counts = new Map();
  for (const item of items) counts.set(keyOf(item), (counts.get(keyOf(item)) ?? 0) + 1);
  return counts;
}

/** By where they faced most of their balls: 1 and 2, 3 and 4, 5 to 7, or 8 and below. */
function groupBatters() {
  const typeAt = (position) => BATTING_TYPES[position <= 2 ? 0 : position <= 4 ? 1 : position <= 7 ? 2 : 3];
  return group('batting', BATTING_TYPES, ({ striker }) => striker, (own) => {
    const counts = countBy(own, ({ position }) => typeAt(position));
    return [...counts].sort((a, b) => b[1] - a[1])[0][0];
  });
}

/**
 * Bowlers count by the phase in which they bowled more than usual. Cricsheet doesn't say who
 * bowls spin, so a middle-overs bowler with a stumping counts as spin: keepers stand up to them.
 */
function groupBowlers() {
  const usual = shares(PHASES, balls, ({ phase }) => phase);
  const types = { powerplay: 'new_ball', middle: 'middle_overs', death: 'death_overs' };
  return group('bowling', BOWLING_TYPES, ({ bowler }) => bowler, (own) => {
    const share = shares(PHASES, own, ({ phase }) => phase);
    const type = types[[...PHASES].sort((a, b) => share[b] / usual[b] - share[a] / usual[a])[0]];
    return type === 'middle_overs' && own.some(({ kind }) => kind === 'stumped') ? 'spin' : type;
  });
}

function group(what, types, nameOf, typeOf) {
  const byName = Map.groupBy(balls, nameOf);
  const result = new Map([...byName].map(([name, own]) => [name, typeOf(own)]));
  for (const type of types) {
    const names = [...result].filter(([, each]) => each === type).map(([name]) => name);
    const count = names.reduce((sum, name) => sum + byName.get(name).length, 0);
    console.log(`${what} ${type}: ${names.length} players, ${count} balls`);
    if (process.env.SHOW_GROUPS) console.log('  ', names.sort((a, b) => byName.get(b).length - byName.get(a).length).slice(0, 25).join(', '));
    if (names.length < SMALLEST_GROUP) throw new Error(`Only ${names.length} players are ${type}`);
  }
  return result;
}

/**
 * Finds multipliers that give each group and situation its real share of every outcome, all at
 * once. So a lower-order batter isn't blamed twice for batting when few wickets are left.
 */
function fitAdjustments() {
  const LEVELS = { batting: BATTING_TYPES, bowling: BOWLING_TYPES, wickets: WICKETS_IN_HAND, required: REQUIRED_RATES };
  const names = Object.keys(LEVELS);
  const cells = new Map();
  for (const ball of balls) {
    const key = [ball.phase, ...names.map((name) => ball[name])].join();
    let cell = cells.get(key);
    if (!cell) cells.set(key, (cell = { ball, count: 0, seen: Object.fromEntries(OUTCOMES.map((name) => [name, 0])) }));
    cell.count += ball.weight;
    cell.seen[ball.outcome] += ball.weight;
  }
  const fitted = Object.fromEntries(
    names.map((name) => [name, Object.fromEntries(LEVELS[name].map((level) => [level, Object.fromEntries(ADJUSTED.map((each) => [each, 1]))]))]),
  );
  for (let round = 0; round < ROUNDS; round++) {
    for (const name of names) {
      for (const level of LEVELS[name]) {
        const real = Object.fromEntries(OUTCOMES.map((each) => [each, 0]));
        const expected = { ...real };
        for (const { ball, count, seen } of cells.values()) {
          if (ball[name] !== level) continue;
          const weights = adjust(outcomes[ball.phase], names.map((each) => fitted[each][ball[each]]));
          const all = Object.values(weights).reduce((sum, weight) => sum + weight, 0);
          for (const each of OUTCOMES) {
            real[each] += seen[each];
            expected[each] += (count * weights[each]) / all;
          }
        }
        for (const each of ADJUSTED) {
          fitted[name][level][each] = within((fitted[name][level][each] * real[each]) / expected[each], ONE_LIMIT);
        }
      }
    }
  }
  return fitted;
}

/** Overs bowled by each type in each phase, compared with how many such bowlers a side has. */
function chooseBowlers() {
  const overs = new Map();
  used.forEach((match) => {
    for (const { overs: list, super_over } of match.innings) {
      if (super_over) continue;
      for (const { over, deliveries } of list) {
        const key = `${phaseOf(over + 1)},${bowlingTypes.get(deliveries[0].bowler)}`;
        overs.set(key, (overs.get(key) ?? 0) + 1);
      }
    }
  });
  const inSquads = countBy(SQUADS.flatMap(({ players }) => players).filter(({ bowls }) => bowls), ({ bowls }) => bowls);
  return Object.fromEntries(
    PHASES.map((phase) => {
      const each = BOWLING_TYPES.map((type) => (overs.get(`${phase},${type}`) ?? 0) / (inSquads.get(type) ?? 1));
      const all = each.reduce((sum, value) => sum + value, 0);
      return [phase, Object.fromEntries(BOWLING_TYPES.map((type, index) => [type, each[index] / all]))];
    }),
  );
}

function averages(own, innings) {
  const per = (valueOf) => own.reduce((sum, ball) => sum + Number(valueOf(ball)), 0) / innings;
  return {
    total: per(({ total }) => total),
    wickets: per(({ out }) => out),
    boundaries: per(({ boundary }) => boundary),
    extras: per(({ extras }) => extras),
  };
}

function write() {
  const round = (value) => (Number.isInteger(value) ? value : Number(value.toPrecision(4)));
  const literal = (value, depth = 0) => {
    if (typeof value !== 'object') return typeof value === 'string' ? `'${value}'` : String(round(value));
    if (Array.isArray(value)) return `[${value.map((each) => literal(each)).join(', ')}]`;
    const entries = Object.entries(value).map(([key, each]) => [/^([a-z_]\w*|\d|[1-9]\d+)$/i.test(key) ? key : `'${key}'`, each]);
    if (entries.every(([, each]) => typeof each !== 'object')) return `{ ${entries.map(([key, each]) => `${key}: ${literal(each)}`).join(', ')} }`;
    const space = '  '.repeat(depth + 1);
    return `{\n${entries.map(([key, each]) => `${space}${key}: ${literal(each, depth + 1)},\n`).join('')}${'  '.repeat(depth)}}`;
  };
  const source = {
    seasons,
    matches: used.length,
    deliveries: balls.length,
    perInnings: {
      both: averages(balls, used.length * 2),
      first: averages(balls.filter(({ innings }) => innings === 1), used.length),
      second: averages(balls.filter(({ innings }) => innings === 2), used.length),
    },
  };
  const table = {
    outcomes, dismissals, byeRuns, batting: factors.batting, bowling: factors.bowling,
    wicketsInHand: factors.wickets, requiredRate: factors.required, bowlerChoice,
  };
  writeFileSync(
    TABLE,
    `// GENERATED by scripts/calibrate.mjs. Don't edit: run "npm run calibrate" instead.
//
// Simulation calibrated with data from Cricsheet, ODC-By 1.0
// (https://cricsheet.org, https://opendatacommons.org/licenses/by/1-0/).
//
// Only averages of groups are here: no real match, team or player. Super overs, no-results, DLS
// and other shortened matches are left out.
//
// Rare deliveries count as the nearest one that the simulator has:
// - 5 runs off the bat count as 4.
// - A no-ball is one run. Runs hit or run off it are left out.
// - A wide worth more than one run counts as that many one-run wides, so the runs stay right.
// - 3 byes or leg-byes count as 2, and 5 as 4.
// - A wicket has no runs. A stumping or run-out off a wide is a wicket, not a wide.
// - Hit wicket counts as bowled. Retirements and obstruction count as ordinary balls.

import type { Calibration } from './probabilities.js';

/** What the table was made from, and what the simulator is tested against. */
export const SOURCE = ${literal(source)};

export const CALIBRATION: Calibration = ${literal(table)};
`,
  );
  console.log(`Wrote src/server/calibration.ts from ${balls.length} deliveries.`);
}
