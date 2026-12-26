// npm run test:load -- <url> [clients] [seconds] [--signups 50] [--predictions]
// Watches the live feed with many clients and checks order, completeness and timing.
// --signups creates that many accounts, all together, a quarter of the way through.
// --predictions then makes all of them predict the same over at once, and checks their points.

import { randomBytes } from 'node:crypto';
import { parseArgs } from 'node:util';
import WebSocket from 'ws';

/** Or half of them, if there are fewer than 20, so that some are always connected. */
const DROPPED_CLIENTS = 10;
const MAX_SPREAD_MS = 1000;
const MAX_GAP_MS = 3000;
const TYPICAL_DELAY_WARNING_MS = 1000;
const OPEN_WITHIN_MS = 30_000;
const CATCH_UP_WITHIN_MS = 15_000;
/** The same waits as the web app. */
const RETRY_DELAYS_MS = [1000, 2000, 5000, 10_000];

const REPLY_WITHIN_MS = 60_000;
/** For the predicted over to end, after the time is up if need be. */
const SCORED_WITHIN_MS = 60_000;
const BUCKETS = ['0-5', '6-10', '11+'];

let options = { positionals: [], values: {} };
try {
  options = parseArgs({
    allowPositionals: true,
    options: { signups: { type: 'string', default: '0' }, predictions: { type: 'boolean', default: false } },
  });
} catch {
  // Reported below.
}
const [address, clientsText = '50', secondsText = '300'] = options.positionals;
const signupCount = Number(options.values.signups);
const predicts = options.values.predictions;
const clientCount = Number(clientsText);
const seconds = Number(secondsText);
let base;
try {
  base = new URL(address);
} catch {
  // Reported below.
}
if (
  !base || !['http:', 'https:'].includes(base.protocol) ||
  !Number.isInteger(clientCount) || clientCount < 1 || !(seconds > 0) ||
  !Number.isInteger(signupCount) || signupCount < 0 ||
  (predicts && signupCount === 0)
) {
  console.error('Usage: npm run test:load -- <url> [clients] [seconds] [--signups 50 [--predictions]]');
  console.error('Such as: npm run test:load -- http://localhost:3000 50 300 --signups 50 --predictions');
  process.exit(2);
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** When each ball first reached any client. */
const firstSeen = new Map();
const emitted = new Map();
/** { seq, time, openedAt }, one for every ball received. */
const receipts = [];
const totals = { repeated: 0, outOfOrder: 0, plannedDrops: 0, otherDrops: 0, failedAttempts: 0, overResults: 0 };

class Client {
  seen = new Set();
  last = null;
  first = null;
  socket = null;
  /** When the connection opened, for reconnections only. */
  openedAt = 0;
  isOpen = false;
  failures = 0;

  connect() {
    const url = new URL('/ws', base);
    url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
    url.searchParams.set('matchId', 'demo');
    if (this.last !== null) url.searchParams.set('since', String(this.last));
    const isReconnection = this.last !== null;
    const socket = new WebSocket(url);
    this.socket = socket;
    socket.on('open', () => {
      this.isOpen = true;
      if (isReconnection) this.openedAt = Date.now();
    });
    socket.on('message', (data) => {
      const time = Date.now();
      if (socket === this.socket) this.receive(JSON.parse(String(data)), time);
    });
    socket.on('error', () => undefined);
    socket.on('close', () => {
      if (socket !== this.socket || finished) return;
      if (this.isOpen) totals.otherDrops++;
      else totals.failedAttempts++;
      this.isOpen = false;
      setTimeout(() => {
        if (!finished) this.connect();
      }, RETRY_DELAYS_MS[Math.min(this.failures++, RETRY_DELAYS_MS.length - 1)]);
    });
  }

  receive(ball, time) {
    if (ball.type === 'over_result') totals.overResults++;
    // Only balls have a seq, so nothing else, such as chat, can count as one.
    if (ball.type !== 'ball') return;
    const { seq } = ball;
    this.failures = 0;
    if (this.seen.has(seq)) {
      totals.repeated++;
      return;
    }
    if (this.last !== null && seq < this.last) totals.outOfOrder++;
    this.seen.add(seq);
    this.first ??= seq;
    this.last = Math.max(this.last ?? 0, seq);
    if (!firstSeen.has(seq) || time < firstSeen.get(seq)) firstSeen.set(seq, time);
    emitted.set(seq, Date.parse(ball.emittedAt));
    receipts.push({ seq, time, openedAt: this.openedAt });
  }

  /** Cuts the connection without a goodbye, waits, then reconnects from the last seq. */
  async dropFor(ms) {
    // Without a ball there is no seq to continue from.
    while (!timeIsUp && !(this.isOpen && this.last !== null)) await pause(50);
    if (timeIsUp) return;
    const old = this.socket;
    this.socket = null;
    this.isOpen = false;
    old.terminate();
    totals.plannedDrops++;
    await pause(ms);
    this.connect();
  }
}

/** How long each sign-up took, and what the others got instead of 201. */
const signups = { times: [], problems: [], tokens: [] };

async function signUp(run, n) {
  const started = Date.now();
  try {
    const response = await fetch(new URL('/api/auth/signup', base), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: `load-${run}-${n}@example.com`, password: randomBytes(12).toString('hex'), name: `Load ${n}`,
      }),
      signal: AbortSignal.timeout(REPLY_WITHIN_MS),
    });
    const body = await response.json().catch(() => null);
    if (response.status === 201) {
      signups.times.push(Date.now() - started);
      signups.tokens.push(body.token);
    } else signups.problems.push(response.status);
  } catch (error) {
    signups.problems.push(error.cause?.code ?? error.name);
  }
}

const predictions = { accepted: [], refused: 0, problems: [], times: [], wrong: 0, summary: '' };

async function getJson(path, token) {
  const response = await fetch(new URL(path, base), {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal: AbortSignal.timeout(REPLY_WITHIN_MS),
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

async function predict(token, body) {
  const started = Date.now();
  try {
    const response = await fetch(new URL('/api/matches/demo/predictions', base), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REPLY_WITHIN_MS),
    });
    const reply = await response.json().catch(() => null);
    predictions.times.push(Date.now() - started);
    if (response.status === 201) predictions.accepted.push({ token, prediction: reply });
    // The over may start before a slow server gets to them all. These accounts are new, so
    // any other refusal is a fault.
    else if (reply?.error?.code === 'over_not_open') predictions.refused++;
    else predictions.problems.push(`${response.status} ${reply?.error?.code ?? ''}`.trim());
  } catch (error) {
    predictions.problems.push(error.cause?.code ?? error.name);
  }
}

/** All new accounts predict the same over together. Then each accepted one's points are checked. */
async function predictTogether() {
  let match;
  let isEarly = false;
  // Early in an over, so that the next one stays open for as long as possible.
  while (!isEarly) {
    [match] = (await getJson('/api/matches')).matches;
    const bowled = match.legalBalls - (match.currentOver - 1) * 6;
    isEarly = match.currentOver > 0 && match.currentOver < 20 && bowled <= 2;
    if (!isEarly) await pause(500);
  }
  const { currentInnings: innings, matchStartSeq } = match;
  const over = match.currentOver + 1;
  await Promise.all(signups.tokens.map((token, n) => predict(token, { innings, over, bucket: BUCKETS[n % 3] })));

  const readOne = async ({ token, prediction }) =>
    (await getJson(`/api/matches/demo/predictions?matchStartSeq=${matchStartSeq}`, token))
      .predictions.find((each) => each.id === prediction?.id);
  const [first] = predictions.accepted;
  if (!first) return;
  const deadline = Date.now() + SCORED_WITHIN_MS;
  while ((await readOne(first))?.status === 'pending' && Date.now() < deadline) await pause(500);

  const { balls } = await getJson(`/api/matches/demo/balls?since=${matchStartSeq - 1}&limit=1000`);
  const end = balls.findIndex((ball) => ball.result);
  const own = (end < 0 ? balls : balls.slice(0, end + 1)).filter((ball) => ball.innings === innings && ball.over === over);
  const runs = own.reduce((sum, ball) => sum + ball.runs, 0);
  const right = runs <= 5 ? 0 : runs <= 10 ? 1 : 2;
  const status = own.length === 0 ? 'void' : 'scored';
  // A few at a time: this part only checks the result.
  const left = [...predictions.accepted];
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let each = left.pop(); each; each = left.pop()) {
      const points = status === 'void' ? 0 : [10, 3, 0][Math.abs(BUCKETS.indexOf(each.prediction.bucket) - right)];
      const stored = await readOne(each);
      if (stored?.status !== status || stored.points !== points) predictions.wrong++;
    }
  }));
  predictions.summary = `innings ${innings}, over ${over}: ${own.length === 0 ? 'never bowled, so void' : `${runs} runs`}`;
}

let timeIsUp = false;
let finished = false;
const clients = Array.from({ length: clientCount }, () => new Client());

console.log(`Connecting ${clientCount} clients to ${base.origin} for ${seconds} s…`);
const connectingSince = Date.now();
for (const client of clients) client.connect();
while (clients.some((client) => !client.isOpen)) {
  if (Date.now() - connectingSince > OPEN_WITHIN_MS) {
    const open = clients.filter((client) => client.isOpen).length;
    console.error(`FAIL: only ${open} of ${clientCount} clients connected within ${OPEN_WITHIN_MS / 1000} s.`);
    process.exit(1);
  }
  await pause(10);
}

const startedAt = Date.now();
const durationMs = seconds * 1000;
const progress = setInterval(() => {
  const latest = Math.max(0, ...firstSeen.keys());
  console.log(`  ${Math.round((Date.now() - startedAt) / 1000)} s: ${firstSeen.size} balls, latest ${latest}`);
}, 30_000);

const chosen = [...clients].sort(() => Math.random() - 0.5)
  .slice(0, Math.min(DROPPED_CLIENTS, Math.floor(clientCount / 2)));
const drops = chosen.map(async (client) => {
  await pause(durationMs * (0.05 + Math.random() * 0.7));
  await client.dropFor(Math.min(durationMs * 0.15, 1000 + Math.random() * 9000));
});
const creating = (async () => {
  if (signupCount === 0) return;
  await pause(durationMs / 4);
  const run = randomBytes(5).toString('hex');
  await Promise.all(Array.from({ length: signupCount }, (_, n) => signUp(run, n + 1)));
  if (!predicts) return;
  try {
    await predictTogether();
  } catch (error) {
    predictions.problems.push(error.cause?.code ?? error.message);
  }
})();
await pause(durationMs);
const endedAt = Date.now();
timeIsUp = true;
clearInterval(progress);
await Promise.all([...drops, creating]);

// Only balls that every client should have. A ball sent while the last client was still
// connecting could already be on its way to the others, so the first second isn't judged.
const judged = [...firstSeen.keys()]
  .filter((seq) => firstSeen.get(seq) >= startedAt + Math.min(1000, durationMs / 10) && firstSeen.get(seq) <= endedAt)
  .sort((a, b) => a - b);
const firstJudged = judged[0];
const lastJudged = judged.at(-1);

const catchUpSince = Date.now();
while (
  judged.length > 0 && Date.now() - catchUpSince < CATCH_UP_WITHIN_MS &&
  clients.some((client) => (client.last ?? 0) < lastJudged)
) await pause(20);
finished = true;
for (const client of clients) client.socket?.terminate();

let missing = 0;
for (const client of clients) {
  // From the client's own first ball, or the first that everyone should have.
  const from = Math.min(client.first ?? firstJudged, firstJudged);
  for (let seq = from; seq <= lastJudged; seq++) if (!client.seen.has(seq)) missing++;
}

// A ball that others already had when this client reconnected is catch-up, so it isn't timed.
const live = receipts.filter(({ seq, openedAt }) => firstSeen.get(seq) > openedAt);
const spreads = new Map();
for (const { seq, time } of live) {
  spreads.set(seq, Math.max(spreads.get(seq) ?? 0, time - firstSeen.get(seq)));
}
const bySize = (a, b) => a - b;
const spread = [...spreads.values()].sort(bySize);
const delays = live.map(({ seq, time }) => time - emitted.get(seq)).sort(bySize);
const at = (sorted, share) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * share) - 1)];

// Includes the waits before the first ball and after the last, in case the match stops.
const moments = [
  startedAt,
  ...[...firstSeen.values()].filter((time) => time > startedAt && time <= endedAt).sort(bySize),
  endedAt,
];
const longestGap = Math.max(...moments.slice(1).map((time, index) => time - moments[index]));

const ms = (value) => (value === undefined ? 'none' : `${value} ms`);
const signupTimes = signups.times.sort(bySize);
const signupLine = signupCount === 0 ? '' : `
Accounts created together       ${signupTimes.length} of ${signupCount}, median ${ms(at(signupTimes, 0.5))}, slowest ${ms(signupTimes.at(-1))}`;
const predictTimes = predictions.times.sort(bySize);
const scoredRight = predictions.accepted.length - predictions.wrong;
const predictLines = !predicts ? '' : `
Predictions sent together       ${signups.tokens.length}: ${predictions.accepted.length} accepted, ${predictions.refused} refused as too late, ${predictions.problems.length} failed
Prediction response time        median ${ms(at(predictTimes, 0.5))}, 95% ${ms(at(predictTimes, 0.95))}, slowest ${ms(predictTimes.at(-1))}
Accepted and scored correctly   ${predictions.summary ? `${scoredRight} of ${predictions.accepted.length} (${predictions.summary})` : 'not checked'}`;
console.log(`
Clients                         ${clientCount}, for ${seconds} s
Balls checked                   ${judged.length}${judged.length ? ` (seq ${firstJudged} to ${lastJudged})` : ''}
Clients dropped and reconnected ${totals.plannedDrops}
Other lost connections          ${totals.otherDrops}
Failed connection attempts      ${totals.failedAttempts}
Balls received as catch-up      ${receipts.length - live.length} (not timed)
Over results received           ${totals.overResults} (not balls)${signupLine}${predictLines}

Missing                         ${missing}
Repeated                        ${totals.repeated}
Out of order                    ${totals.outOfOrder}
First to last client            median ${ms(at(spread, 0.5))}, 95% ${ms(at(spread, 0.95))}, maximum ${ms(spread.at(-1))}
Received after emittedAt        median ${ms(at(delays, 0.5))}, 95% ${ms(at(delays, 0.95))}, maximum ${ms(delays.at(-1))}
Longest gap between balls       ${ms(longestGap)}

"Received after emittedAt" compares two clocks. If the server is another computer, any
difference between its clock and this one is included.`);

if (at(delays, 0.5) > TYPICAL_DELAY_WARNING_MS) {
  console.log(`\n*** WARNING: typical delay is ${ms(at(delays, 0.5))}, above 1 s. Clients see balls late, or the clocks differ. ***`);
}

const failures = [
  judged.length === 0 && 'no balls to check',
  missing > 0 && `${missing} missing`,
  totals.repeated > 0 && `${totals.repeated} repeated`,
  totals.outOfOrder > 0 && `${totals.outOfOrder} out of order`,
  (spread.at(-1) ?? 0) > MAX_SPREAD_MS && 'more than 1 s between the first and last client',
  longestGap > MAX_GAP_MS && 'more than 3 s between balls',
  predicts && predictions.accepted.length === 0 && 'no prediction was accepted',
  predictions.problems.length > 0 && `${predictions.problems.length} predictions failed (${[...new Set(predictions.problems)].join(', ')})`,
  predictions.wrong > 0 && `${predictions.wrong} predictions scored wrongly`,
  signups.problems.length > 0 && `${signups.problems.length} sign-ups failed (${[...new Set(signups.problems)].join(', ')})`,
].filter(Boolean);
console.log(failures.length ? `\nFAIL: ${failures.join('; ')}.` : '\nPASS');
process.exit(failures.length ? 1 : 0);
