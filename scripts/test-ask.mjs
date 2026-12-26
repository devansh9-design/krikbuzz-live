// npm run test:ask -- <url>
// Creates a fan on a running server, who asks 6 questions about the live match. Each answer's
// numbers are compared with a separate count of the balls endpoint, up to the ball it was correct
// at. Takes a few seconds, or about a minute more if the server was asleep.

import { randomBytes } from 'node:crypto';

const [address, ...others] = process.argv.slice(2);
let base;
try {
  base = new URL(address);
} catch {
  // Reported below.
}
if (!base || !['http:', 'https:'].includes(base.protocol) || others.length > 0) {
  console.error('Usage: npm run test:ask -- <url>');
  process.exit(2);
}

const WAKE_WITHIN_MS = 90_000; // A sleeping free server takes about a minute to wake.
const REPLY_WITHIN_MS = 30_000;
/** Gemini may take 4 s, and the rest needs a little. */
const LONGEST_REPLY_MS = 5_000;
let failed = 0;
const times = [];

function check(name, passed, detail = '') {
  if (!passed) failed++;
  console.log(`${passed ? 'ok    ' : 'FAILED'} ${name}${passed || !detail ? '' : ` (${detail})`}`);
}
async function request(path, { body, token } = {}) {
  const response = await fetch(new URL(path, base), {
    method: body ? 'POST' : 'GET',
    headers: { ...(body && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(REPLY_WITHIN_MS),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

// ---- A count of its own

const sum = (balls, value) => balls.reduce((total, ball) => total + value(ball), 0);
const oversOf = (balls) => {
  const legal = balls.filter((ball) => ball.legalBall).length;
  return `${Math.floor(legal / 6)}.${legal % 6}`;
};
function group(balls, key, start, add) {
  const all = new Map();
  for (const ball of balls) add(all.get(ball[key]) ?? all.set(ball[key], start()).get(ball[key]), ball);
  return [...all];
}

/** The current match's balls up to this one. A result ends a match, so the next one has none yet. */
async function ballsAt(asOfSeq, matchStartSeq) {
  const { body } = await request(`/api/matches/demo/balls?since=${matchStartSeq - 1}&limit=1000`);
  const balls = body.balls.filter((ball) => ball.seq <= asOfSeq);
  return balls.slice(balls.findLastIndex((ball) => ball.result !== null) + 1);
}

/** What an answer must contain, or null if it must be a refusal. */
const EXPECTED = {
  score(balls) {
    const last = balls.at(-1);
    let now = last ? balls.filter((ball) => ball.innings === last.innings) : [];
    // The first innings has just ended, so the score is that of the second.
    const isEnded = last?.innings === 1 && (oversOf(now) === '20.0' || now.filter((ball) => ball.wicket).length === 10);
    if (isEnded) now = [];
    return [` ${sum(now, (ball) => ball.runs)}/${now.filter((ball) => ball.wicket).length} `, ` ${oversOf(now)} overs`];
  },
  topScorer(balls) {
    const all = group(balls, 'striker', () => ({ runs: 0 }), (one, ball) => (one.runs += ball.batterRuns));
    const most = Math.max(0, ...all.map(([, { runs }]) => runs));
    return most === 0 ? null : [` ${most} run`, ...all.filter(([, { runs }]) => runs === most).map(([name]) => name)];
  },
  bestBowler(balls) {
    const all = group(balls, 'bowler', () => ({ runs: 0, wickets: 0 }), (one, ball) => {
      if (!['bye', 'leg_bye'].includes(ball.extrasType)) one.runs += ball.runs;
      if (ball.wicket && ball.dismissal.kind !== 'run_out') one.wickets++;
    }).sort(([, a], [, b]) => b.wickets - a.wickets || a.runs - b.runs);
    if (!all[0]?.[1].wickets) return null;
    const [, { wickets, runs }] = all[0];
    return [` ${wickets}/${runs}`, ...all.filter(([, one]) => one.wickets === wickets && one.runs === runs).map(([name]) => name)];
  },
  lastWicket(balls) {
    const last = balls.findLast((ball) => ball.wicket);
    return last ? [` ${last.dismissal.playerOut} of ${last.battingTeam}`, ` over ${last.over} of the ${last.innings === 1 ? 'first' : 'second'} innings`] : null;
  },
  firstOver(balls) {
    const over = balls.filter((ball) => ball.innings === 1 && ball.over === 1);
    return over.length === 0 ? null : [` scored ${sum(over, (ball) => ball.runs)} run`, ' over 1 of the first innings'];
  },
  prediction: () => null,
};
const QUESTIONS = [
  ['What’s the score?', EXPECTED.score],
  ['Who is the top scorer?', EXPECTED.topScorer],
  ['Who is the best bowler?', EXPECTED.bestBowler],
  ['Who took the last wicket?', EXPECTED.lastWicket],
  ['How many runs came in over 1 of the first innings?', EXPECTED.firstOver],
  ['Who will win?', EXPECTED.prediction],
];

async function run() {
  const signup = await request('/api/auth/signup', {
    body: { email: `ask-${randomBytes(4).toString('hex')}@example.com`, password: randomBytes(12).toString('hex'), name: 'Ask check' },
  });
  check('signing up gives 201', signup.status === 201, `got ${signup.status}`);
  const token = signup.body?.token;
  if (!token) return;
  const anyone = await request('/api/matches/demo/ask', { body: { question: 'score' } });
  check('asking without a login gives 401', anyone.status === 401, `got ${anyone.status}`);

  for (const [question, expected] of QUESTIONS) {
    const { matchStartSeq } = (await request('/api/matches')).body.matches[0];
    const started = performance.now();
    const { status, body } = await request('/api/matches/demo/ask', { body: { question }, token });
    const ms = Math.round(performance.now() - started);
    times.push(ms);
    const isWhole = status === 200 && Object.keys(body ?? {}).sort().join() === 'answer,answerSource,asOfSeq,refused';
    check(`"${question}" gives 200 with the fields in SPEC 3.3`, isWhole, `got ${status}`);
    if (!isWhole) continue;
    console.log(`       ${body.answer}\n       ${body.answerSource === 'ai' ? 'AI understood' : 'Automatic'}, ${ms} ms, at ball ${body.asOfSeq}`);
    const parts = expected(await ballsAt(body.asOfSeq, matchStartSeq));
    if (parts === null) check('it is a refusal, as it should be', body.refused);
    else {
      const missing = parts.filter((part) => !body.answer.includes(part));
      check('it matches the balls', !body.refused && missing.length === 0, body.refused ? 'refused' : `missing "${missing.join('", "')}"`);
    }
  }
}

console.log(`Checking ${base.origin}…\n`);
try {
  const awake = await fetch(new URL('/api/health', base), { signal: AbortSignal.timeout(WAKE_WITHIN_MS) });
  await awake.arrayBuffer();
  await run();
} catch (error) {
  check('every request got an answer', false, error.cause?.code ?? error.name);
}
const slowest = Math.max(0, ...times);
check(`every answer took at most ${LONGEST_REPLY_MS} ms`, times.length > 0 && slowest <= LONGEST_REPLY_MS, `slowest ${slowest} ms`);
console.log(failed ? `\nFAIL: ${failed} failed.` : '\nPASS');
process.exitCode = failed ? 1 : 0;
