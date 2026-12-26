// npm run test:predict -- <url>
// Creates a fan on a running server, predicts the next over, waits for it to end, and checks
// the points and the leaderboard against the balls. Takes about a minute.

import { randomBytes } from 'node:crypto';
import WebSocket from 'ws';

const [address, ...others] = process.argv.slice(2);
let base;
try {
  base = new URL(address);
} catch {
  // Reported below.
}
if (!base || !['http:', 'https:'].includes(base.protocol) || others.length > 0) {
  console.error('Usage: npm run test:predict -- <url>');
  process.exit(2);
}

const REPLY_WITHIN_MS = 90_000; // A sleeping free server takes about a minute to wake.
const RESULT_WITHIN_MS = 90_000;
/** An innings can end before the predicted over begins. Then another over is tried. */
const MAX_TRIES = 4;
const BUCKETS = ['0-5', '6-10', '11+'];
const MATCH = '/api/matches/demo';
let failed = 0;

function check(name, passed, detail = '') {
  if (!passed) failed++;
  console.log(`${passed ? 'ok    ' : 'FAILED'} ${name}${passed || !detail ? '' : ` (${detail})`}`);
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A GET, or a POST if there is a body. */
async function request(path, { body, token } = {}) {
  const response = await fetch(new URL(path, base), {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(REPLY_WITHIN_MS),
  });
  return { status: response.status, body: await response.json().catch(() => null) };
}

/** Prints the status and error code only: a body could hold a token. */
function expectStatus(name, response, status, code) {
  const got = `${response.status} ${response.body?.error?.code ?? ''}`.trim();
  check(name, response.status === status && response.body?.error?.code === code, `got ${got}`);
}

const demo = async () => {
  const { status, body } = await request('/api/matches');
  if (status !== 200) throw new Error(`GET /api/matches gave ${status}`);
  return body.matches[0];
};

/** Waits until the next over will stay open for several balls, so the checks aren't rushed. */
async function openOver() {
  for (;;) {
    const match = await demo();
    const bowled = match.legalBalls - (match.currentOver - 1) * 6;
    if (match.currentOver > 0 && match.currentOver < 20 && bowled <= 3) {
      return { innings: match.currentInnings, over: match.currentOver + 1 };
    }
    await pause(1000);
  }
}

/** The over's balls, or none if it was never bowled. */
async function ballsOf({ matchStartSeq, innings, over }) {
  const { body } = await request(`${MATCH}/balls?since=${matchStartSeq - 1}&limit=1000`);
  const end = body.balls.findIndex((ball) => ball.result);
  const match = end < 0 ? body.balls : body.balls.slice(0, end + 1);
  return match.filter((ball) => ball.innings === innings && ball.over === over);
}

const messages = [];
function watch() {
  const url = new URL('/ws?matchId=demo', base);
  url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(url);
  socket.on('message', (data) => {
    const message = JSON.parse(String(data));
    // Chat and commentary can arrive between a ball and its over_result.
    if (message.type === 'ball' || message.type === 'over_result') messages.push(message);
  });
  socket.on('error', () => undefined);
  return socket;
}

async function run() {
  const signup = await request('/api/auth/signup', {
    body: { email: `predict-${randomBytes(5).toString('hex')}@example.com`, password: randomBytes(12).toString('hex'), name: 'Predict check' },
  });
  expectStatus('signup gives 201', signup, 201);
  const { token, user } = signup.body ?? {};
  if (!token) return;
  const predict = (body) => request(`${MATCH}/predictions`, { body, token });

  const wrong = { innings: 1, over: 21, bucket: '0-5' };
  expectStatus('a prediction without a login gives 401', await request(`${MATCH}/predictions`, { body: wrong }), 401, 'unauthorized');
  expectStatus('over 21 gives 400', await predict(wrong), 400, 'invalid_request');
  const before = await request(`${MATCH}/leaderboard`);
  check('the leaderboard is public, and leaves out a fan with no points',
    before.status === 200 && !before.body.leaderboard.some((entry) => entry.userId === user.id));

  for (let tries = 1; ; tries++) {
    const open = await openOver();
    const name = `innings ${open.innings}, over ${open.over}`;
    const bucket = BUCKETS[Math.floor(Math.random() * BUCKETS.length)];
    const saved = await predict({ ...open, bucket });
    expectStatus(`${name}: ${bucket} gives 201`, saved, 201);
    if (saved.status !== 201) return;
    expectStatus('a second pick gives 409', await predict({ ...open, bucket: '6-10' }), 409, 'prediction_exists');
    // The over in progress is always closed.
    expectStatus('an over that has started gives 409', await predict({ ...open, over: open.over - 1, bucket }), 409, 'over_not_open');
    expectStatus('the other innings gives 409', await predict({ ...open, innings: 3 - open.innings, bucket }), 409, 'over_not_open');

    console.log(`       waiting for over ${open.over} to end…`);
    const deadline = Date.now() + RESULT_WITHIN_MS;
    let mine;
    do {
      await pause(1000);
      const { body } = await request(`${MATCH}/predictions?matchStartSeq=${saved.body.matchStartSeq}`, { token });
      mine = body?.predictions?.find((each) => each.id === saved.body.id);
    } while (mine?.status === 'pending' && Date.now() < deadline);
    check('the first pick was kept', mine?.bucket === bucket);

    const balls = await ballsOf(saved.body);
    if (balls.length === 0) {
      check('the over was never bowled, so it is void with 0 points', mine?.status === 'void' && mine.points === 0);
      if (tries === MAX_TRIES) return check(`an over was bowled within ${MAX_TRIES} tries`, false);
      continue;
    }
    const runs = balls.reduce((sum, ball) => sum + ball.runs, 0);
    const right = runs <= 5 ? 0 : runs <= 10 ? 1 : 2;
    const points = [10, 3, 0][Math.abs(BUCKETS.indexOf(bucket) - right)];
    check(`${runs} runs in ${balls.length} balls: ${bucket} earns ${points}`,
      mine?.status === 'scored' && mine.points === points, `got ${mine?.status} ${mine?.points}`);

    await pause(500);
    const at = messages.findIndex((each) => each.type === 'over_result' && each.innings === open.innings && each.over === open.over);
    const result = messages[at];
    check('over_result came right after the last ball, with the same runs',
      result?.runs === runs && result.bucket === BUCKETS[right] && messages[at - 1]?.seq === balls.at(-1).seq,
      result ? `got ${result.runs} runs after ball ${messages[at - 1]?.seq}` : 'it never came');

    const { body } = await request(`${MATCH}/leaderboard`);
    const table = body.leaderboard;
    const own = table.find((entry) => entry.userId === user.id);
    check('the leaderboard has those points', own?.points === points && own.correctPredictions === (points === 10 ? 1 : 0));
    const isAhead = (a, b) => a.points > b.points || (a.points === b.points && a.correctPredictions > b.correctPredictions);
    check(`all ${table.length} ranks are right`,
      table.every((entry) => entry.rank === 1 + table.filter((other) => isAhead(other, entry)).length));
    check('the leaderboard has no email', !JSON.stringify(body).includes('@example.com')
      && table.every((entry) => Object.keys(entry).sort().join() === 'correctPredictions,name,points,rank,userId'));
    return;
  }
}

console.log(`Checking ${base.origin}…\n`);
const socket = watch();
try {
  await run();
} catch (error) {
  check('every request got an answer', false, error.cause?.code ?? error.message);
}
socket.terminate();
console.log(failed ? `\nFAIL: ${failed} failed.` : '\nPASS');
process.exitCode = failed ? 1 : 0;
