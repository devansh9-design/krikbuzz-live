// npm run test:auth -- <url> [--forged]
// Checks accounts and the admin-only endpoint on a running server. The admin login is read from
// ADMIN_EMAIL and ADMIN_PASSWORD, and nothing secret is ever printed.
// --forged checks only that forged address headers can't get around the login limit.

import { randomBytes } from 'node:crypto';

const args = process.argv.slice(2);
const forged = args.includes('--forged');
const [address, ...others] = args.filter((arg) => arg !== '--forged');
let base;
try {
  base = new URL(address);
} catch {
  // Reported below.
}
if (!base || !['http:', 'https:'].includes(base.protocol) || others.length > 0) {
  console.error('Usage: npm run test:auth -- <url> [--forged]');
  process.exit(2);
}
const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;
if (!forged && !(ADMIN_EMAIL && ADMIN_PASSWORD)) {
  console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD to the admin login of that server.');
  process.exit(2);
}

const REPLY_WITHIN_MS = 90_000; // A sleeping free server takes about a minute to wake.
const id = randomBytes(5).toString('hex');
let failed = 0;

function check(name, passed, detail = '') {
  if (!passed) failed++;
  console.log(`${passed ? 'ok    ' : 'FAILED'} ${name}${passed || !detail ? '' : ` (${detail})`}`);
}

async function post(path, { body, token, headers } = {}) {
  const response = await fetch(new URL(path, base), {
    method: 'POST',
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
      ...headers,
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(REPLY_WITHIN_MS),
  });
  return { status: response.status, headers: response.headers, body: await response.json().catch(() => null) };
}

/** Prints the status and error code only: a body could hold a token. */
function expectStatus(name, response, status, code) {
  const got = `${response.status} ${response.body?.error?.code ?? ''}`.trim();
  check(name, response.status === status && response.body?.error?.code === code, `got ${got}`);
}

async function checkAccounts() {
  const fan = { email: `check-${id}@example.com`, password: randomBytes(12).toString('hex'), name: 'Live check' };
  const isWelcome = ({ token, user } = {}, email, role) =>
    typeof token === 'string' && token.split('.').length === 3 && user?.email === email && user.role === role &&
    Object.keys(user).sort().join() === 'email,id,name,role';

  const signup = await post('/api/auth/signup', { body: { ...fan, email: ` ${fan.email.toUpperCase()} `, role: 'admin' } });
  expectStatus('signup gives 201', signup, 201);
  check('signup returns a token and a fan, although "admin" was sent', isWelcome(signup.body ?? {}, fan.email, 'fan'));
  expectStatus('the same email again gives 409', await post('/api/auth/signup', { body: fan }), 409, 'email_taken');
  const short = { ...fan, email: `x${fan.email}`, password: '12345' };
  expectStatus('a short password gives 400', await post('/api/auth/signup', { body: short }), 400, 'invalid_request');

  const login = await post('/api/auth/login', { body: fan });
  expectStatus('login gives 200', login, 200);
  check('login returns a token and the same user',
    isWelcome(login.body ?? {}, fan.email, 'fan') && login.body.user.id === signup.body?.user?.id);
  const wrong = await post('/api/auth/login', { body: { ...fan, password: 'not the password' } });
  expectStatus('a wrong password gives 401', wrong, 401, 'invalid_credentials');
  const unknown = await post('/api/auth/login', { body: { ...fan, email: `nobody-${id}@example.com` } });
  check('an unknown email gives the same answer',
    unknown.status === 401 && JSON.stringify(unknown.body) === JSON.stringify(wrong.body), `got ${unknown.status}`);

  const simulate = '/api/matches/sandbox/simulate';
  const token = login.body?.token ?? 'none';
  expectStatus('simulate without a login gives 401', await post(simulate), 401, 'unauthorized');
  const changed = token.slice(0, -4) + (token.endsWith('AAAA') ? 'BBBB' : 'AAAA');
  expectStatus('simulate with a changed token gives 401', await post(simulate, { token: changed }), 401, 'unauthorized');
  expectStatus('simulate as a fan gives 403', await post(simulate, { token }), 403, 'forbidden');

  const admin = await post('/api/auth/login', { body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD } });
  expectStatus('the admin can log in', admin, 200);
  check('the admin has the admin role', admin.body?.user?.role === 'admin');
  const adminToken = admin.body?.token ?? 'none';
  const started = await post(simulate, { token: adminToken });
  expectStatus('simulate as the admin gives 202', started, 202);
  check('it says "started" or "already_running", for sandbox',
    ['started', 'already_running'].includes(started.body?.status) && started.body.matchId === 'sandbox');
  const again = await post(simulate, { token: adminToken });
  check('a second request says "already_running"', again.status === 202 && again.body?.status === 'already_running');
  const demo = await post('/api/matches/demo/simulate', { token: adminToken });
  check('demo is always "already_running"', demo.status === 202 && demo.body?.status === 'already_running');
  expectStatus('an unknown match gives 404', await post('/api/matches/other/simulate', { token: adminToken }), 404, 'not_found');
}

async function checkForgedAddresses() {
  const body = { email: `forged-${id}@example.com`, password: 'not the password' };
  const attempt = (headers) => post('/api/auth/login', { body, headers });
  for (let n = 1; n <= 11; n++) {
    const response = await attempt({ 'X-Forwarded-For': `203.0.113.${n}` });
    const name = `failed login ${n}, forged X-Forwarded-For 203.0.113.${n}`;
    if (n <= 10) expectStatus(`${name}: 401`, response, 401, 'invalid_credentials');
    else {
      expectStatus(`${name}: 429`, response, 429, 'rate_limited');
      check('it has Retry-After in seconds', /^[1-9]\d*$/.test(response.headers.get('retry-after') ?? ''));
    }
  }
  // Render's proxy refuses its own header with 403. Elsewhere the server ignores all of these.
  for (const header of ['CF-Connecting-IP', 'True-Client-IP', 'X-Real-IP', 'Forwarded']) {
    const { status } = await attempt({ [header]: header === 'Forwarded' ? 'for=203.0.113.99' : '203.0.113.99' });
    check(`a forged ${header} doesn't get another try`, status === 429 || status === 403, `got ${status}`);
  }
  console.log(`\nWithin 15 minutes, log in from another network as ${body.email} with any password.`);
  console.log('The page must say "Wrong email or password.", not "Too many failed logins."');
}

console.log(`Checking ${base.origin}…\n`);
try {
  await (forged ? checkForgedAddresses() : checkAccounts());
} catch (error) {
  check('every request got an answer', false, error.cause?.code ?? error.name);
}
console.log(failed ? `\nFAIL: ${failed} failed.` : '\nPASS');
process.exitCode = failed ? 1 : 0;
