// npm run test:commentary -- <url> [minutes]
// Watches the live match, by default for 5 minutes. Reports how many balls got a line, how long
// after the ball, and checks each line against its own ball. Needs `npm run build` first, because
// it uses the server's own checker. It never calls Google itself.

import WebSocket from 'ws';

const [address, minutesText = '5', ...others] = process.argv.slice(2);
const minutes = Number(minutesText);
let base;
try {
  base = new URL(address);
} catch {
  // Reported below.
}
if (!base || !['http:', 'https:'].includes(base.protocol) || !(minutes > 0) || others.length > 0) {
  console.error('Usage: npm run test:commentary -- <url> [minutes]');
  process.exit(2);
}
let modules;
try {
  modules = await Promise.all(
    ['server/commentary', 'server/commentary-check', 'shared/scoreboard'].map((name) => import(`../dist/${name}.js`)),
  );
} catch (error) {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  console.error('Run "npm run build" first.');
  process.exit(2);
}
const [{ factsOf }, { checkLine, lineKey }, { closeInnings, countBall, newScoreboard }] = modules;

const WAKE_WITHIN_MS = 90_000; // A sleeping free server takes about a minute to wake.
const MAX_GAP_MS = 3000;
/** The targets in SPEC 3.11. */
const TARGET = { share: 95, seconds: 40 };
/** Balls bowled this close to the end may still be waiting for their line, so they aren't counted. */
const durationMs = minutes * 60_000;
const settleMs = Math.min(60_000, durationMs / 2);
const RETRY_DELAYS_MS = [1000, 2000, 5000, 10_000];

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const getJson = async (path) => {
  const response = await fetch(new URL(path, base), { signal: AbortSignal.timeout(WAKE_WITHIN_MS) });
  if (!response.ok) throw new Error(`${path} gave ${response.status}`);
  return response.json();
};

/** By seq: when the ball arrived, and when each line for it did. */
const watched = new Map();
const events = [];
let last = null;
let drops = 0;
let failures = 0;
let finished = false;
let socket;

function connect() {
  const url = new URL('/ws?matchId=demo', base);
  url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  if (last !== null) url.searchParams.set('since', String(last));
  socket = new WebSocket(url);
  socket.on('message', (data) => {
    const at = Date.now();
    const message = JSON.parse(String(data));
    if (message.type === 'ball') {
      failures = 0;
      last = message.seq;
      // A ball that comes late, after a lost connection, can't be timed.
      watched.set(message.seq, { at, emittedAt: Date.parse(message.emittedAt), ai: null, fallback: null });
    } else if (message.type === 'commentary') events.push({ ...message, at });
  });
  socket.on('error', () => undefined);
  socket.on('close', () => {
    if (finished) return;
    drops++;
    setTimeout(() => !finished && connect(), RETRY_DELAYS_MS[Math.min(failures++, RETRY_DELAYS_MS.length - 1)]);
  });
}

console.log(`Watching ${base.origin} for ${minutes} minute${minutes === 1 ? '' : 's'}…`);
await getJson('/api/health');
const { matchStartSeq } = (await getJson('/api/matches')).matches[0];
connect();
const startedAt = Date.now();
const progress = setInterval(() => {
  const ai = new Set(events.filter((event) => event.commentarySource === 'ai').map(({ seq }) => seq)).size;
  console.log(`  ${Math.round((Date.now() - startedAt) / 1000)} s: ${watched.size} balls, AI lines for ${ai}`);
}, 60_000);
await pause(durationMs);
finished = true;
const endedAt = Date.now();
clearInterval(progress);
socket.terminate();

// The whole match is needed, because a line may give the score, and may not repeat an earlier line.
const stored = [];
for (;;) {
  const { balls } = await getJson(`/api/matches/demo/balls?since=${stored.at(-1)?.seq ?? matchStartSeq - 1}&limit=1000`);
  stored.push(...balls);
  if (balls.length < 1000) break;
}
const facts = new Map();
const matchOf = new Map();
let board = newScoreboard();
let match = 0;
for (const ball of stored) {
  const after = countBall(board, ball);
  facts.set(ball.seq, factsOf(ball, after));
  matchOf.set(ball.seq, match);
  board = closeInnings(after);
  if (ball.result) {
    board = newScoreboard();
    match++;
  }
}

/** Lines that aren't true of their ball. */
const wrong = [];
const repeated = [];
function check(seq, line, source) {
  const rejection = checkLine(line, facts.get(seq));
  if (rejection) wrong.push(`ball ${seq}, ${source}: "${line}" (${rejection.reason}: ${rejection.detail})`);
}
for (const event of events) {
  const { seq, commentary, commentarySource, at } = event;
  if (facts.has(seq)) check(seq, commentary, commentarySource);
  const ball = watched.get(seq);
  if (!ball) continue;
  if (ball[commentarySource] !== null) repeated.push(`ball ${seq} was sent two ${commentarySource === 'ai' ? 'AI' : 'fallback'} lines`);
  else if (commentarySource === 'fallback' && ball.ai !== null) repeated.push(`ball ${seq} was sent a fallback after its AI line`);
  ball[commentarySource] ??= at;
}
const sent = new Set(events.map(({ seq, commentary }) => `${seq} ${commentary}`));
const firstWith = new Map();
for (const { seq, commentary, commentarySource } of stored) {
  if (commentary === null) continue;
  if (!sent.has(`${seq} ${commentary}`)) check(seq, commentary, commentarySource);
  if (commentarySource !== 'ai') continue;
  // Only AI lines: a small bank of fallbacks must repeat itself.
  const key = `${matchOf.get(seq)} ${lineKey(commentary)}`;
  if (firstWith.has(key)) repeated.push(`balls ${firstWith.get(key)} and ${seq} have the same line: "${commentary}"`);
  firstWith.set(key, seq);
}

const judged = stored.filter(({ seq }) => watched.get(seq)?.at <= endedAt - settleMs);
const withSource = (source) => judged.filter((ball) => ball.commentarySource === source);
const share = (balls) => `${balls.length} (${judged.length ? ((100 * balls.length) / judged.length).toFixed(1) : 0}%)`;
const at = (sorted, part) => sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * part) - 1)];
const seconds = (ms) => (ms === undefined ? 'none' : `${(ms / 1000).toFixed(1)} s`);
const delaysOf = (source) => judged
  .map(({ seq }) => watched.get(seq))
  .filter((ball) => ball[source] !== null && ball.at - ball.emittedAt < 5000)
  .map((ball) => ball[source] - ball.at)
  .sort((a, b) => a - b);
const delayLine = (delays) => `median ${seconds(at(delays, 0.5))}, 95% ${seconds(at(delays, 0.95))}, maximum ${seconds(delays.at(-1))}`;
const ai = delaysOf('ai');
const inTime = judged.length ? (100 * ai.filter((ms) => ms <= TARGET.seconds * 1000).length) / judged.length : 0;

// Between balls by the server's clock, so a lost connection here isn't counted as a gap in play.
const times = [...watched.values()].map(({ emittedAt }) => emittedAt).sort((a, b) => a - b);
const newest = stored.at(-1);
const longestGap = Math.max(0, ...times.slice(1).map((time, index) => time - times[index]));
const quietEnd = watched.size === 0 || newest.seq - Math.max(...watched.keys()) > 0 ? 0 : endedAt - Math.max(...[...watched.values()].map((ball) => ball.at));

console.log(`
Balls watched               ${watched.size}
Balls judged                ${judged.length} (not those of the last ${settleMs / 1000} s, whose lines may still come)
Now with an AI line         ${share(withSource('ai'))}
Now with a fallback         ${share(withSource('fallback'))}
Now with no line            ${share(withSource(null))}
AI line after the ball      ${delayLine(ai)}
Fallback after the ball     ${delayLine(delaysOf('fallback'))}
Lines the checker refuses   ${wrong.length}
Repeated lines              ${repeated.length}
Longest gap between balls   ${seconds(Math.max(longestGap, quietEnd))}
Lost connections            ${drops}

SPEC 3.11 target: ${TARGET.share}% of balls get their AI line within ${TARGET.seconds} s while watched.
${inTime >= TARGET.share ? 'Met' : '*** MISSED'}: ${inTime.toFixed(1)}% did.${inTime >= TARGET.share ? '' : ' ***'}`);
for (const problem of [...wrong, ...repeated].slice(0, 20)) console.log(`  ${problem}`);

const problems = [
  judged.length === 0 && 'no balls to judge',
  wrong.length > 0 && `${wrong.length} wrong lines`,
  repeated.length > 0 && `${repeated.length} repeated lines`,
  Math.max(longestGap, quietEnd) > MAX_GAP_MS && 'more than 3 s between balls',
].filter(Boolean);
console.log(problems.length ? `\nFAIL: ${problems.join('; ')}.` : '\nPASS (a missed target is not a failure)');
process.exitCode = problems.length ? 1 : 0;
