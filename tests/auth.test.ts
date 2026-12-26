// Accounts over the API, on a real PostgreSQL.

import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { SignJWT } from 'jose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openAccounts, type Accounts } from '../src/server/accounts.js';
import { buildApp } from '../src/server/app.js';
import { NO_AI } from '../src/server/ai.js';
import type { Ask } from '../src/server/ask.js';
import { openChat } from '../src/server/chat.js';
import { createLimit } from '../src/server/limit.js';
import { openPredictions, type Predictions } from '../src/server/predictions.js';
import { openStores, type MatchStores } from '../src/server/store.js';
import type { AuthResponse } from '../src/shared/types.js';
import { newTestPool, startTestServer, TEST_AUTH, wipe } from './helpers.js';

const pool = newTestPool();
let stores: MatchStores;
let accounts: Accounts;
let predictions: Predictions;
const chat = openChat(pool, createLimit(), NO_AI);
let app: FastifyInstance;
let logged: string[] = [];

beforeAll(async () => {
  await wipe(pool);
  stores = await openStores(pool);
  accounts = await openAccounts(pool, TEST_AUTH.jwtSecret);
  predictions = openPredictions(pool, createLimit());
});
beforeEach(async () => {
  await pool.query('DELETE FROM users');
  logged = [];
  // A new app has an empty login limit.
  app = buildApp({ stores, accounts, predictions, chat, ask: {} as Ask, logStream: { write: (line) => logged.push(line) } });
});
afterAll(() => pool.end());

const asha = { email: 'asha@example.com', password: 'correct horse', name: 'Asha' };

const post = (url: string, payload?: unknown, more: object = {}) =>
  app.inject({ method: 'POST', url, payload: payload as object, ...more });
const signup = (body: unknown) => post('/api/auth/signup', body);
const login = (body: unknown, more?: object) => post('/api/auth/login', body, more);
const simulate = (token?: string, id = 'demo', payload?: unknown) =>
  post(`/api/matches/${id}/simulate`, payload, {
    headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  });
const count = async () => (await pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n;

type Response = Awaited<ReturnType<typeof post>>;
function expectError(response: Response, status: number, code: string) {
  expect(response.statusCode).toBe(status);
  expect(response.json()).toEqual({ error: { code, message: expect.any(String) } });
}

describe('signup', () => {
  it('creates a fan, and returns exactly the fields in SPEC 3.4', async () => {
    const response = await signup(asha);
    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({
      token: expect.any(String),
      user: { id: expect.stringMatching(/^[0-9a-f-]{36}$/), email: asha.email, name: 'Asha', role: 'fan' },
    });
  });

  it('stores an Argon2id hash with at least 19 MiB and 2 passes', async () => {
    await signup(asha);
    const { rows } = await pool.query('SELECT * FROM users');
    expect(Object.keys(rows[0]).sort()).toEqual(['created_at', 'email', 'id', 'name', 'password_hash', 'role']);
    const [, memory, passes] = /^\$argon2id\$v=19\$m=(\d+),t=(\d+),p=1\$/.exec(rows[0].password_hash)!;
    expect(Number(memory)).toBeGreaterThanOrEqual(19 * 1024);
    expect(Number(passes)).toBeGreaterThanOrEqual(2);
  });

  it('puts only the user id and the expiry in the token, 7 days ahead', async () => {
    const { token, user } = (await signup(asha)).json<AuthResponse>();
    const [header, payload] = token.split('.').slice(0, 2).map((part) => JSON.parse(String(Buffer.from(part, 'base64url'))));
    expect(header).toEqual({ alg: 'HS256' });
    expect(payload).toEqual({ sub: user.id, exp: expect.any(Number) });
    expect(Math.abs(payload.exp - Date.now() / 1000 - 7 * 24 * 3600)).toBeLessThan(5);
  });

  it('ignores a role that is sent', async () => {
    const response = await signup({ ...asha, role: 'admin', id: 'x', extra: 1 });
    expect(response.json().user.role).toBe('fan');
    expect((await pool.query('SELECT role FROM users')).rows).toEqual([{ role: 'fan' }]);
    expectError(await simulate(response.json().token), 403, 'forbidden');
  });

  it('trims the email and stores it in lower case', async () => {
    expect((await signup({ ...asha, email: '  Asha@Example.COM ' })).json().user.email).toBe(asha.email);
    expectError(await signup(asha), 409, 'email_taken');
    expect((await login({ email: ' ASHA@example.com', password: asha.password })).statusCode).toBe(200);
  });

  it('gives 409 to all but one of several requests together', async () => {
    const responses = await Promise.all(Array.from({ length: 8 }, () => signup(asha)));
    expect(responses.map((response) => response.statusCode).sort()).toEqual([201, ...Array(7).fill(409)]);
    for (const response of responses) if (response.statusCode === 409) expectError(response, 409, 'email_taken');
    expect(await count()).toBe(1);
  });

  const longEmail = (length: number) => `${'a'.repeat(length - 12)}@example.com`;

  it.each([
    ['an email of 254 characters', { email: longEmail(254) }],
    ['a password of 6', { password: '123456' }],
    ['a password of 128', { password: 'p'.repeat(128) }],
    ['a password of 128 emoji', { password: '🏏'.repeat(128) }],
    ['a name of 1', { name: 'A' }],
    ['a name of 50', { name: 'n'.repeat(50) }],
  ])('accepts %s', async (_what, change) => {
    const body = { ...asha, ...change };
    expect((await signup(body)).statusCode).toBe(201);
    expect((await login(body)).statusCode).toBe(200);
  });

  it.each([
    ['an email of 255 characters', { email: longEmail(255) }],
    ['an email without @', { email: 'asha.example.com' }],
    ['an email with a space', { email: 'as ha@example.com' }],
    ['an email with a zero byte', { email: 'a\0sha@example.com' }],
    ['an empty email', { email: '' }],
    ['no email', { email: undefined }],
    ['an email that is not text', { email: ['asha@example.com'] }],
    ['a password of 5', { password: '12345' }],
    ['a password of 129', { password: 'p'.repeat(129) }],
    ['no password', { password: undefined }],
    ['a password that is a number', { password: 12345678 }],
    ['an empty name', { name: '' }],
    ['a name of spaces', { name: '   ' }],
    ['a name of 51', { name: 'n'.repeat(51) }],
    ['a name with a zero byte', { name: 'As\0ha' }],
    ['no name', { name: undefined }],
    ['a null name', { name: null }],
  ])('refuses %s with 400', async (_what, change) => {
    expectError(await signup({ ...asha, ...change }), 400, 'invalid_request');
    expect(await count()).toBe(0);
  });
});

it.each(['/api/auth/signup', '/api/auth/login'])('%s refuses a body that is not a JSON object', async (url) => {
  const headers = { 'content-type': 'application/json' };
  for (const payload of ['', '{', 'null', '[]', '"text"', '7']) {
    expectError(await app.inject({ method: 'POST', url, headers, payload }), 400, 'invalid_request');
  }
  expectError(await app.inject({ method: 'POST', url }), 400, 'invalid_request');
  expectError(
    await app.inject({ method: 'POST', url, headers: { 'content-type': 'text/plain' }, payload: 'hello' }),
    400, 'invalid_request',
  );
});

describe('login', () => {
  it('returns the same fields as signup', async () => {
    const { user } = (await signup(asha)).json<AuthResponse>();
    const response = await login(asha);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ token: expect.any(String), user });
  });

  it('gives the same 401 for a wrong password and an unknown email, in similar time', async () => {
    await signup(asha);
    // Different addresses, so the limit isn't reached.
    const timed = async (body: object, n: number) => {
      const started = performance.now();
      const response = await login(body, { remoteAddress: `10.0.0.${n}` });
      return { response, ms: performance.now() - started };
    };
    const wrong: number[] = [];
    const unknown: number[] = [];
    for (let n = 1; n <= 15; n++) {
      const one = await timed({ ...asha, password: 'wrong password' }, n);
      const other = await timed({ ...asha, email: 'nobody@example.com' }, n);
      expectError(one.response, 401, 'invalid_credentials');
      expect(other.response.statusCode).toBe(401);
      expect(other.response.body).toBe(one.response.body);
      wrong.push(one.ms);
      unknown.push(other.ms);
    }
    const middle = (times: number[]) => times.sort((a, b) => a - b)[7]!;
    const ratio = middle(unknown) / middle(wrong);
    expect(ratio).toBeGreaterThan(0.6);
    expect(ratio).toBeLessThan(1.6);
  });

  it('treats a password that is too short as wrong', async () => {
    await signup(asha);
    expectError(await login({ ...asha, password: 'x' }), 401, 'invalid_credentials');
  });

  it.each([
    ['no email', { email: undefined }],
    ['an invalid email', { email: 'asha' }],
    ['no password', { password: undefined }],
    ['an empty password', { password: '' }],
    ['a password of 129', { password: 'p'.repeat(129) }],
    ['a password that is not text', { password: { a: 1 } }],
  ])('refuses %s with 400', async (_what, change) => {
    expectError(await login({ ...asha, ...change }), 400, 'invalid_request');
  });
});

describe('login limit', () => {
  const wrong = { ...asha, password: 'wrong password' };
  const statuses = (responses: Response[]) => responses.map((response) => response.statusCode).sort();

  it('gives 429 to the 11th failure, even with the right password, and to nobody else', async () => {
    await signup(asha);
    await signup({ ...asha, email: 'ben@example.com' });
    for (let n = 0; n < 10; n++) expect((await login(wrong)).statusCode).toBe(401);
    for (const body of [wrong, asha, { ...asha, email: ' ASHA@EXAMPLE.COM' }]) {
      const response = await login(body);
      expectError(response, 429, 'rate_limited');
      const seconds = Number(response.headers['retry-after']);
      expect(Number.isInteger(seconds) && seconds > 890 && seconds <= 900).toBe(true);
    }
    expect((await login({ ...asha, email: 'ben@example.com' })).statusCode).toBe(200);
    expect((await login(asha, { remoteAddress: '198.51.100.7' })).statusCode).toBe(200);
  });

  it('lets only ten through when all are sent together', async () => {
    await signup(asha);
    expect(statuses(await Promise.all(Array.from({ length: 25 }, () => login(wrong))))).toEqual([
      ...Array(10).fill(401), ...Array(15).fill(429),
    ]);
  });

  it('does not count successful logins', async () => {
    await signup(asha);
    for (let n = 0; n < 12; n++) expect((await login(asha)).statusCode).toBe(200);
    for (let n = 0; n < 9; n++) await login(wrong);
    expect((await login(asha)).statusCode).toBe(200);
    expect(statuses([await login(wrong), await login(wrong)])).toEqual([401, 429]);
  });

  it('does not count a failure of the server', async () => {
    await pool.query('ALTER TABLE users RENAME TO hidden');
    try {
      for (let n = 0; n < 11; n++) expectError(await login(asha), 500, 'internal_error');
    } finally {
      await pool.query('ALTER TABLE hidden RENAME TO users');
    }
    expect((await login(asha)).statusCode).toBe(401);
  });

  it('ignores forged address headers, except the one Cloudflare sets on Render', async () => {
    const forged = (n: number) => ({
      headers: {
        'x-forwarded-for': `203.0.113.${n}`, 'x-real-ip': `203.0.113.${n}`,
        'true-client-ip': `203.0.113.${n}`, 'cf-connecting-ip': `203.0.113.${n}`,
      },
    });
    for (let n = 0; n < 10; n++) expect((await login(wrong, forged(n))).statusCode).toBe(401);
    expect((await login(wrong, forged(10))).statusCode).toBe(429);

    app = buildApp({ stores, accounts, predictions, chat, ask: {} as Ask, onRender: true });
    const via = (n: number, visitor: string) => ({
      headers: { 'x-forwarded-for': `203.0.113.${n}, ${visitor}`, 'cf-connecting-ip': visitor },
    });
    for (let n = 0; n < 10; n++) expect((await login(wrong, via(n, '198.51.100.1'))).statusCode).toBe(401);
    expect((await login(wrong, via(10, '198.51.100.1'))).statusCode).toBe(429);
    expect((await login(wrong, via(10, '198.51.100.2'))).statusCode).toBe(401);
  });

  it('counts a whole IPv6 /64 as one address', async () => {
    app = buildApp({ stores, accounts, predictions, chat, ask: {} as Ask, onRender: true });
    const from = (address: string) => ({ headers: { 'cf-connecting-ip': address } });
    for (let n = 0; n < 10; n++) await login(wrong, from(`2001:db8:0:7:${n}::1`));
    expect((await login(wrong, from('2001:0db8::7:ffff:0:0:9'))).statusCode).toBe(429);
    expect((await login(wrong, from('2001:db8:0:8::1'))).statusCode).toBe(401);
  });
});

describe('tokens', () => {
  const key = (secret: string) => new TextEncoder().encode(secret);
  const make = (sub: string, change: { secret?: string; alg?: string; exp?: string | number | null } = {}) => {
    const { secret = TEST_AUTH.jwtSecret, alg = 'HS256', exp = '1h' } = change;
    const jwt = new SignJWT().setProtectedHeader({ alg }).setSubject(sub);
    return (exp === null ? jwt : jwt.setExpirationTime(exp)).sign(key(secret));
  };

  it('refuses every token that is missing, changed, expired or wrongly signed', async () => {
    const { token, user } = (await signup(asha)).json<AuthResponse>();
    await pool.query(`UPDATE users SET role = 'admin'`);
    // The helper's own token works, so the refusals below have the reason they name.
    expect((await simulate(await make(user.id))).statusCode).toBe(202);

    const [header, , signature] = token.split('.');
    const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const unsigned = `${encode({ alg: 'none' })}.${encode({ sub: user.id, exp })}.`;
    const changed = `${header}.${encode({ sub: user.id, exp: exp + 1e6 })}.${signature}`;
    const sha512 = `${encode({ alg: 'HS512' })}.${encode({ sub: user.id, exp })}`;
    const wrongAlgorithm = `${sha512}.${createHmac('sha512', TEST_AUTH.jwtSecret).update(sha512).digest('base64url')}`;
    const bad: Record<string, string | undefined> = {
      missing: undefined,
      nonsense: 'abc',
      changed,
      unsigned,
      wrongAlgorithm,
      expired: await make(user.id, { exp: Math.floor(Date.now() / 1000) - 1 }),
      'without an expiry': await make(user.id, { exp: null }),
      'signed with another secret': await make(user.id, { secret: 'x'.repeat(40) }),
      'for nobody': await make('00000000-0000-4000-8000-000000000000'),
      'for an invalid id': await make("' OR 1=1"),
    };
    for (const [name, value] of Object.entries(bad)) {
      const response = await simulate(value);
      expect(response.statusCode, name).toBe(401);
      expectError(response, 401, 'unauthorized');
    }
    const headers = { authorization: `Basic ${token}` };
    expectError(await post('/api/matches/demo/simulate', undefined, { headers }), 401, 'unauthorized');
  });

  it('reads the role from the database on every request', async () => {
    const { token } = (await signup(asha)).json<AuthResponse>();
    expectError(await simulate(token), 403, 'forbidden');
    await pool.query(`UPDATE users SET role = 'admin'`);
    expect((await simulate(token)).statusCode).toBe(202);
    await pool.query(`UPDATE users SET role = 'fan'`);
    expectError(await simulate(token), 403, 'forbidden');
    await pool.query('DELETE FROM users');
    expectError(await simulate(token), 401, 'unauthorized');
  });
});

describe('admin', () => {
  const { adminEmail, adminPassword } = TEST_AUTH;
  const admins = async () => (await pool.query('SELECT * FROM users')).rows;

  it('is created once when several servers start together', async () => {
    const all = await Promise.all(Array.from({ length: 5 }, () => accounts.ensureAdmin(adminEmail, adminPassword)));
    expect(all).toEqual(Array(5).fill(true));
    expect(await admins()).toHaveLength(1);
    const { token, user } = (await login({ email: adminEmail, password: adminPassword })).json<AuthResponse>();
    expect(user.role).toBe('admin');
    const response = await simulate(token);
    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ status: 'already_running', matchId: 'demo' });
  });

  it('keeps its hash until the password changes', async () => {
    await accounts.ensureAdmin(adminEmail, adminPassword);
    const [before] = await admins();
    await accounts.ensureAdmin(adminEmail, adminPassword);
    expect(await admins()).toEqual([before]);
    await accounts.ensureAdmin(adminEmail, 'another password');
    const [after] = await admins();
    expect({ ...after, password_hash: '' }).toEqual({ ...before, password_hash: '' });
    expect((await login({ email: adminEmail, password: adminPassword })).statusCode).toBe(401);
    expect((await login({ email: adminEmail, password: 'another password' })).statusCode).toBe(200);
  });

  it('leaves a fan with that email alone, and logs a clear error without the email', async () => {
    await signup({ ...asha, email: adminEmail });
    const before = await admins();
    const server = await startTestServer({
      pool, port: 0, intervalMs: 1000, logStream: { write: (line) => logged.push(line) },
    });
    await server.stop();
    expect(await admins()).toEqual(before);
    expect(logged.join('')).toContain('ADMIN_EMAIL belongs to a fan account');
    expect(logged.join('')).not.toContain(adminEmail);
  });
});

it('never returns or logs a password, hash, token or secret, even when saving fails', async () => {
  const seen: Response[] = [];
  const keep = async (response: Promise<Response>) => {
    seen.push(await response);
    return seen.at(-1)!;
  };
  const { token } = (await signup(asha)).json<AuthResponse>();
  const [{ password_hash: hash }] = (await pool.query('SELECT password_hash FROM users')).rows;
  await keep(signup(asha));
  await keep(login({ ...asha, password: `${asha.password}!` }));
  await keep(signup({ ...asha, name: '' }));
  await keep(simulate(token));
  await keep(simulate(`${token}x`));
  // PostgreSQL's detail for this error quotes the whole row, hash included.
  await pool.query(`ALTER TABLE users ADD CONSTRAINT refuse CHECK (name <> 'Zed') NOT VALID`);
  try {
    expectError(await keep(signup({ ...asha, email: 'zed@example.com', name: 'Zed' })), 500, 'internal_error');
  } finally {
    await pool.query('ALTER TABLE users DROP CONSTRAINT refuse');
  }
  expect(logged.join('')).toContain('refuse');
  const everything = [...logged, ...seen.map((r) => JSON.stringify(r.headers) + r.body)].join('');
  for (const secret of [asha.password, hash, token, TEST_AUTH.jwtSecret, 'argon2']) {
    expect(everything).not.toContain(secret);
  }
});
