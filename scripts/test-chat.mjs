// npm run test:chat -- <url>
// Creates two fans on a running server. One chats and the other watches live. Checks that abuse
// and a sixth message reach nobody, and that every reply takes at most 2.5 s. Takes under a minute.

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
  console.error('Usage: npm run test:chat -- <url>');
  process.exit(2);
}

const WAKE_WITHIN_MS = 90_000; // A sleeping free server takes about a minute to wake.
const REPLY_WITHIN_MS = 30_000;
const LONGEST_REPLY_MS = 2_500;
const ARRIVES_WITHIN_MS = 5_000;
/** How long to watch for a message that must not arrive. */
const QUIET_MS = 1_500;
const CHAT = '/api/matches/demo/chat';
const id = randomBytes(4).toString('hex');
const times = [];
let failed = 0;

function check(name, passed, detail = '') {
  if (!passed) failed++;
  console.log(`${passed ? 'ok    ' : 'FAILED'} ${name}${passed || !detail ? '' : ` (${detail})`}`);
}
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A GET, or a POST if there is a body. */
async function request(what, path, { body, token } = {}) {
  const started = performance.now();
  const response = await fetch(new URL(path, base), {
    method: body ? 'POST' : 'GET',
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(REPLY_WITHIN_MS),
  });
  const reply = { status: response.status, retryAfter: response.headers.get('retry-after'), body: await response.json().catch(() => null) };
  times.push({ what, ms: Math.round(performance.now() - started) });
  return reply;
}

/** Prints the status and error code only: a body could hold a token. */
function expectStatus(name, response, status, code) {
  const got = `${response.status} ${response.body?.error?.code ?? ''}`.trim();
  check(name, response.status === status && response.body?.error?.code === code, `got ${got}`);
}

const received = [];
async function watch() {
  const url = new URL('/ws?matchId=demo', base);
  url.protocol = base.protocol === 'https:' ? 'wss:' : 'ws:';
  const socket = new WebSocket(url);
  socket.on('message', (data) => {
    const message = JSON.parse(String(data));
    if (message.type === 'chat') received.push({ ...message.message, at: performance.now() });
  });
  await new Promise((resolve, reject) => {
    socket.once('open', resolve);
    socket.once('error', reject);
  });
  socket.on('error', () => undefined);
  return socket;
}
const arrivals = (text) => received.filter((each) => each.text === text);
async function arrives(text) {
  const deadline = performance.now() + ARRIVES_WITHIN_MS;
  while (arrivals(text).length === 0 && performance.now() < deadline) await pause(20);
  return arrivals(text)[0];
}

const signUp = async (name) => {
  const signup = await request(`sign up ${name}`, '/api/auth/signup', {
    body: { email: `chat-${id}-${name.toLowerCase()}@example.com`, password: randomBytes(12).toString('hex'), name: `Chat ${name}` },
  });
  expectStatus(`signing up fan ${name} gives 201`, signup, 201);
  return signup.body ?? {};
};

let socket;
async function run() {
  const sender = await signUp('Sender');
  const reader = await signUp('Reader');
  if (!sender.token || !reader.token) return;
  socket = await watch();
  const send = (what, text) => request(what, CHAT, { body: { text }, token: sender.token });

  expectStatus('chatting without a login gives 401', await request('no login', CHAT, { body: { text: 'hi' } }), 401, 'unauthorized');
  expectStatus('301 characters give 400', await send('too long', 'x'.repeat(301)), 400, 'invalid_request');

  const cheer = `What a cover drive! (check ${id})`;
  const started = performance.now();
  const sent = await send('message 1', cheer);
  expectStatus('a message gives 201', sent, 201);
  check('it has exactly the fields in SPEC 3.4',
    Object.keys(sent.body ?? {}).sort().join() === 'createdAt,id,matchId,text,userId,userName'
      && sent.body.text === cheer && sent.body.userId === sender.user.id && sent.body.userName === 'Chat Sender');
  const live = await arrives(cheer);
  check('the other fan receives it live', live?.id === sent.body?.id);
  if (live) console.log(`       it arrived ${Math.round(live.at - started)} ms after it was sent`);

  const abuse = `You are a f*cking idiot (check ${id})`;
  expectStatus('abuse gives 422', await send('message 2, abuse', abuse), 422, 'message_blocked');
  for (const n of [3, 4, 5]) expectStatus(`message ${n} gives 201`, await send(`message ${n}`, `Good over, number ${n} (check ${id})`), 201);

  const extra = `One message too many (check ${id})`;
  const refused = await send('message 6', extra);
  expectStatus('the sixth message gives 429', refused, 429, 'rate_limited');
  const wait = Number(refused.retryAfter);
  check('it has Retry-After, from 1 to 13 s', Number.isInteger(wait) && wait >= 1 && wait <= 13, `got ${refused.retryAfter}`);

  await pause(QUIET_MS);
  const history = await request('history', CHAT, { token: reader.token });
  const shown = (history.body?.messages ?? []).map((each) => each.text);
  check('messages 3, 4 and 5 were received once each, in order',
    received.filter((each) => each.text.startsWith('Good over') && each.text.includes(id)).map((each) => each.text[18]).join() === '3,4,5');
  check('nobody received the blocked message', arrivals(abuse).length === 0);
  check('the blocked message is not in the history', history.status === 200 && !shown.includes(abuse));
  check('nobody received the sixth message', arrivals(extra).length === 0 && !shown.includes(extra));
  const ids = (history.body?.messages ?? []).map((each) => each.id);
  check('the history has the first message, at most 50 messages, oldest first',
    shown.includes(cheer) && ids.length <= 50 && ids.every((each, n) => n === 0 || each > ids[n - 1]));
  check('the history has no email', !JSON.stringify(history.body).includes('@example.com'));

  if (!(wait > 0 && wait < 60)) return;
  console.log(`       waiting ${wait} s, as Retry-After says…`);
  // The full wait is counted from now, although 1.5 s of it has passed, because the time the reply
  // took to arrive isn't known.
  await pause(wait * 1000);
  const again = `Back again (check ${id})`;
  expectStatus('sending works again', await send('message 7', again), 201);
  check('the other fan receives that too', Boolean(await arrives(again)));
}

console.log(`Checking ${base.origin}…\n`);
try {
  const awake = await fetch(new URL('/api/health', base), { signal: AbortSignal.timeout(WAKE_WITHIN_MS) });
  await awake.arrayBuffer();
  await run();
} catch (error) {
  check('every request got an answer', false, error.cause?.code ?? error.name);
}
socket?.terminate();
console.log('\nResponse times');
for (const { what, ms } of times) console.log(`${String(ms).padStart(7)} ms  ${what}`);
const slowest = Math.max(0, ...times.map(({ ms }) => ms));
check(`every response took at most ${LONGEST_REPLY_MS} ms`, times.length > 0 && slowest <= LONGEST_REPLY_MS, `slowest ${slowest} ms`);
console.log(failed ? `\nFAIL: ${failed} failed.` : '\nPASS');
process.exitCode = failed ? 1 : 0;
