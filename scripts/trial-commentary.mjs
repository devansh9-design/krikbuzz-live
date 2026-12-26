// npm run trial:commentary
// Measures how many balls the real Gemini can write commentary for in one request (SPEC 3.11).
// The balls are simulated. Needs npm run build, GEMINI_API_KEY and its limits.
//
//   npm run trial:commentary                          each size three times, up to the first that fails
//   npm run trial:commentary -- --sizes 200,500       only these sizes
//   npm run trial:commentary -- --confirm 200         20 batches in a row of one size (SPEC section 8)
//   npm run trial:commentary -- --recheck             checks the saved replies again, without Gemini
//
// Every reply is saved in trial-output/, which Git ignores. Requests saved there today count
// towards MAX_REQUESTS_A_DAY, whichever run made them.

import { randomBytes } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';

const SIZES = [50, 100, 200, 500, 1000];
const TRIES = 3;
const CONFIRM_BATCHES = 20;
/** For all runs of a day together. */
const MAX_REQUESTS_A_DAY = 60;
const MIN_ACCEPTED = 0.95;
/** The default of COMMENTARY_TIMEOUT_MS. */
const TIMEOUT_MS = 90_000;
const RETRY_AFTER_MS = 60_000;
const QUOTA_CHECK_MS = 2_000;
const OUTPUT = new URL('../trial-output/', import.meta.url);
const REPLIES = new URL('replies.jsonl', OUTPUT);
const SAMPLES = new URL('samples.txt', OUTPUT);

let modules;
try {
  modules = await Promise.all(
    ['server/config', 'server/ai', 'server/ai-quota', 'server/commentary', 'server/match', 'shared/scoreboard']
      .map((name) => import(`../dist/${name}.js`)),
  );
} catch {
  console.error('Run npm run build first.');
  process.exit(2);
}
const [{ aiSettings }, { createAi }, { createAiQuota, AI_TIME_ZONE }, commentary, match, { countBall }] = modules;
const { askForLines, factsOf, MAX_ANSWER_TOKENS, readLines } = commentary;

const stop = (message) => {
  console.error(message);
  process.exit(2);
};
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const percent = (part) => `${(part * 100).toFixed(1)}%`;

let options;
try {
  options = parseArgs({
    options: { sizes: { type: 'string' }, confirm: { type: 'string' }, recheck: { type: 'boolean' } },
  }).values;
} catch (error) {
  stop(error.message);
}
const asSize = (text) => {
  const size = Number(text);
  if (!Number.isInteger(size) || size < 20 || size > 1000) stop('A batch must have from 20 to 1000 balls.');
  return size;
};

let settings;
try {
  settings = aiSettings();
} catch (error) {
  stop(error.message);
}
if (!settings) stop('GEMINI_API_KEY is not set, so there is nothing to test. See "Setup" in README.md.');

// ---- The balls

/** What each batch must have at least one of. */
const KINDS = ['wide', 'no_ball', 'bye', 'leg_bye', 'bowled', 'caught', 'lbw', 'run_out', 'stumped', 'free hit', 'four', 'six', 'result'];
const kindsOf = (ball) => [
  ball.extrasType, ball.dismissal?.kind, ball.freeHit && 'free hit', ball.batterRuns === 4 && 'four',
  ball.batterRuns === 6 && 'six', ball.result && 'result',
];

/** Simulated matches one after another: consecutive balls, plus one of each kind they lack. */
function newBatch(size) {
  const run = randomBytes(6).toString('hex');
  const scenarios = ['standard', 'extras', 'all_out', 'tie'];
  const pool = [];
  const missing = new Set(KINDS);
  const rare = [];
  for (let n = 0; pool.length < size || missing.size > 0; n++) {
    let state = match.startMatch(match.newCycle(`${run}-${n}`, n + 1, 1, scenarios[n % scenarios.length]));
    for (let seq = 1, result = null; result === null; seq++) {
      const next = match.nextDelivery(state, seq);
      result = next.result;
      const facts = factsOf({ ...next.ball, result }, countBall(state.innings, next.ball));
      pool.push(facts);
      const found = kindsOf(facts).filter((kind) => missing.delete(kind));
      if (found.length > 0) rare.push(facts);
      state = next.state;
    }
  }
  // The first of each kind, then whatever fills the batch, all in the order they were bowled.
  const chosen = new Set(rare);
  for (const facts of pool) {
    if (chosen.size >= size) break;
    chosen.add(facts);
  }
  return pool.filter((facts) => chosen.has(facts));
}

// ---- Saved replies

const pacificDate = new Intl.DateTimeFormat('en-CA', { timeZone: AI_TIME_ZONE, dateStyle: 'short' });
mkdirSync(OUTPUT, { recursive: true });
const saved = existsSync(REPLIES)
  ? readFileSync(REPLIES, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
  : [];
let usedToday = saved.filter((each) => pacificDate.format(new Date(each.at)) === pacificDate.format(new Date())).length;

// ---- Judging a reply. The same for a new one and a saved one.

function judge(record) {
  const { results, extra } = readLines(record.answer, record.balls);
  const reasons = {};
  for (const each of results) {
    if (each.outcome === 'rejected') reasons[each.rejection.reason] = (reasons[each.rejection.reason] ?? 0) + 1;
  }
  const count = (outcome) => results.filter((each) => each.outcome === outcome).length;
  return { ...record, results, extra, reasons, accepted: count('accepted'), missing: count('missing') };
}

function printHeader() {
  console.log(' size  try     time   input  output  missing  extra  accepted  rejected because');
}
function printRow({ size, label, ms, problem, inputTokens, outputTokens, missing, extra, accepted, reasons }) {
  const because = Object.entries(reasons).sort((a, b) => b[1] - a[1]).map(([reason, n]) => `${reason} ${n}`).join(', ') || '-';
  console.log(
    `${String(size).padStart(5)}  ${String(label).padStart(3)}  ${(ms / 1000).toFixed(1).padStart(5)} s  ` +
    `${String(inputTokens ?? '?').padStart(6)}  ${String(outputTokens ?? '?').padStart(6)}  ${String(missing).padStart(7)}  ` +
    `${String(extra).padStart(5)}  ${percent(accepted / size).padStart(8)}  ${problem ? `FAILED: ${problem}` : because}`,
  );
}

/** The three rules in SPEC 3.11, for all tries of one size together. */
function rulesFor(rows) {
  const accepted = rows.reduce((sum, each) => sum + each.accepted, 0) / rows.reduce((sum, each) => sum + each.size, 0);
  const slowest = Math.max(...rows.map((each) => each.ms));
  const hasTokens = rows.every(({ inputTokens = Infinity, outputTokens = Infinity }) =>
    inputTokens <= settings.tpm && outputTokens < MAX_ANSWER_TOKENS);
  const finished = rows.every((each) => !each.problem);
  return {
    accepted,
    slowest,
    checks: [
      [`time: slowest ${(slowest / 1000).toFixed(1)} s, limit ${TIMEOUT_MS / 2000} s`, finished && slowest <= TIMEOUT_MS / 2],
      [`accepted: ${percent(accepted)}, needs ${percent(MIN_ACCEPTED)}`, accepted >= MIN_ACCEPTED],
      ['tokens: within the limits a minute and for one answer', hasTokens],
    ],
  };
}

function printRules(size, rows) {
  const { checks } = rulesFor(rows);
  const passed = checks.every(([, isMet]) => isMet);
  console.log(`       ${size}: ${passed ? 'MEETS all three rules' : 'FAILS'} (${checks.map(([text, isMet]) => `${isMet ? 'ok' : 'NOT MET'} ${text}`).join('; ')})\n`);
  return passed;
}

function saveSamples(rows) {
  const lines = { accepted: [], rejected: [] };
  for (const { size, results, balls } of rows) {
    results.forEach((each, index) => {
      if (each.outcome === 'missing') return;
      const { bowler, striker, over, ball, score, wickets, dismissal, extrasType, batterRuns, extras } = balls[index];
      const what = dismissal ? `${dismissal.kind}, ${dismissal.playerOut} out` : extrasType ? `${extras} ${extrasType}` : `${batterRuns} runs`;
      const why = each.outcome === 'rejected' ? `  [${each.rejection.reason}: ${each.rejection.detail}]` : '';
      lines[each.outcome].push(`${each.line}${why}\n      batch of ${size}, over ${over} ball ${ball}: ${bowler} to ${striker}, ${what}, ${score}/${wickets}`);
    });
  }
  const spread = (all, most) => all.filter((_, index) => index % Math.ceil(all.length / most) === 0);
  writeFileSync(SAMPLES, [
    `ACCEPTED (${lines.accepted.length} in all, a sample)`, ...spread(lines.accepted, 200),
    '', `REJECTED (${lines.rejected.length} in all)`, ...lines.rejected, '',
  ].join('\n'));
}

// ---- Asking

let problem = '';
const ai = createAi({
  settings,
  quota: createAiQuota(settings, { commentary: usedToday }),
  onFailure: (reason, status) => (problem = status ? `${reason}, HTTP ${status}` : reason),
});
const gapMs = Math.ceil(60_000 / settings.rpm);
let lastSentAt = 0;

/** One request, once the limits allow it. */
async function askOnce(size, balls) {
  for (;;) {
    await pause(Math.max(0, lastSentAt + gapMs - Date.now()));
    if (usedToday >= MAX_REQUESTS_A_DAY) stop(`\nStopped: ${MAX_REQUESTS_A_DAY} requests have been used today.`);
    problem = '';
    const at = new Date();
    const started = performance.now();
    const { reply } = await askForLines(ai, balls, TIMEOUT_MS);
    const ms = Math.round(performance.now() - started);
    // Not sent, because this minute is full or Google asked to wait.
    if (reply.outcome === 'failed' && problem === '') {
      if (reply.reason === 'day_limit') stop('\nStopped: the day\'s quota for commentary is used up.');
      await pause(QUOTA_CHECK_MS);
      continue;
    }
    lastSentAt = at.getTime();
    usedToday += 1;
    const { tokens, inputTokens } = reply;
    const record = {
      at: at.toISOString(), model: settings.model, size, ms, inputTokens,
      outputTokens: tokens === undefined || inputTokens === undefined ? undefined : tokens - inputTokens,
      problem: reply.outcome === 'answered' ? '' : problem || "stopped by Gemini's safety filter",
      answer: reply.outcome === 'answered' ? reply.answer : null,
      balls,
    };
    appendFileSync(REPLIES, `${JSON.stringify(record)}\n`);
    return record;
  }
}

const wasBusy = (row) => /HTTP (429|5\d\d)/.test(row.problem);

/** Asks once more if Google was overloaded, because that says nothing about the size. */
async function ask(size, label) {
  const balls = newBatch(size);
  let row = judge({ ...(await askOnce(size, balls)), label });
  if (wasBusy(row)) {
    printRow(row);
    console.log('       Google was busy, so this is asked once more in a minute.');
    await pause(RETRY_AFTER_MS);
    row = judge({ ...(await askOnce(size, balls)), label });
  }
  printRow(row);
  return row;
}

// ---- The runs

if (options.recheck) {
  if (saved.length === 0) stop('There are no saved replies yet.');
  const rows = saved.map((record, index) => judge({ ...record, label: index + 1 }));
  printHeader();
  rows.forEach(printRow);
  console.log();
  const counted = rows.filter((each) => !wasBusy(each));
  for (const size of new Set(counted.map((each) => each.size))) printRules(size, counted.filter((each) => each.size === size));
  saveSamples(rows);
} else if (options.confirm !== undefined) {
  const size = asSize(options.confirm);
  if (usedToday + CONFIRM_BATCHES > MAX_REQUESTS_A_DAY) {
    stop(`This needs ${CONFIRM_BATCHES} requests, but ${usedToday} of ${MAX_REQUESTS_A_DAY} have been used today. The day ends at midnight Pacific time.`);
  }
  console.log(`Asking ${settings.model} for ${CONFIRM_BATCHES} batches of ${size}. ${usedToday} requests used today.\n`);
  printHeader();
  const rows = [];
  for (let n = 1; n <= CONFIRM_BATCHES; n++) rows.push(await ask(size, n));
  saveSamples(rows);
  const good = rows.filter((each) => !each.problem && each.ms <= TIMEOUT_MS && each.missing === 0).length;
  console.log(`\n${good} of ${CONFIRM_BATCHES} batches finished within ${TIMEOUT_MS / 1000} s with every line present.`);
  printRules(size, rows);
  console.log(good === CONFIRM_BATCHES ? 'PASS' : 'FAIL');
  process.exitCode = good === CONFIRM_BATCHES ? 0 : 1;
} else {
  const sizes = options.sizes ? options.sizes.split(',').map(asSize) : SIZES;
  console.log(`Asking ${settings.model}, at most ${settings.rpm} requests a minute. ${usedToday} requests used today.\n`);
  printHeader();
  const rows = [];
  let chosen = null;
  for (const size of sizes) {
    const tries = [];
    for (let n = 1; n <= TRIES; n++) tries.push(await ask(size, n));
    rows.push(...tries);
    saveSamples(rows);
    if (!printRules(size, tries)) break;
    chosen = size;
  }
  console.log(chosen ? `Largest size that meets the rules: ${chosen}` : 'No size meets the rules.');
}
console.log(`Requests used today: ${usedToday}. Lines: trial-output/samples.txt`);
