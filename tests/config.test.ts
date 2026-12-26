import { rootCertificates } from 'node:tls';
import { expect, it } from 'vitest';
import { aiSettings, authSettings, ballInterval, commentarySettings, databaseSettings, testDatabaseUrl } from '../src/server/config.js';

const main = 'postgresql://user:hunter2@localhost:5432/krikbuzz_dev';
const test = 'postgresql://user:hunter2@localhost:5432/krikbuzz_test';
const remote = 'postgresql://user:hunter2@db.example.com:5432/postgres';

it('accepts two separate local databases', () => {
  expect(databaseSettings({ DATABASE_URL: main })).toEqual({ url: main, ssl: false });
  expect(testDatabaseUrl({ DATABASE_URL: main, TEST_DATABASE_URL: test })).toBe(test);
});

it.each([
  ['missing', undefined],
  ['empty', ''],
  ['not a URL', 'hunter2'],
  ['another protocol', 'mysql://user:hunter2@localhost/db'],
  ['a parameter that turns off checking', `${remote}?sslmode=no-verify`],
  ['a parameter that changes the host', `${main}?host=db.example.com`],
  ['no database name', 'postgresql://user:hunter2@localhost'],
])('refuses a DATABASE_URL that is %s, without repeating it', (_reason, value) => {
  let message = '';
  try {
    databaseSettings({ DATABASE_URL: value });
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message).toContain('DATABASE_URL');
  expect(message).not.toContain('hunter2');
});

it.each([
  ['missing', undefined, main],
  ['not marked as a test database', 'postgresql://localhost/krikbuzz_latest', main],
  ['on another computer', 'postgresql://db.example.com/krikbuzz_test', main],
  ['the same database as DATABASE_URL', test, test],
  ['the same database under another host name', test, test.replace('localhost', '127.0.0.1')],
])('refuses a TEST_DATABASE_URL that is %s', (_reason, value, dev) => {
  expect(() => testDatabaseUrl({ DATABASE_URL: dev, TEST_DATABASE_URL: value })).toThrow();
});

it('uses 2.5 s between balls unless told otherwise', () => {
  expect(ballInterval({})).toBe(2500);
  expect(ballInterval({ BALL_INTERVAL_MS: '' })).toBe(2500);
  expect(ballInterval({ BALL_INTERVAL_MS: '20' })).toBe(20);
  expect(ballInterval({ BALL_INTERVAL_MS: '3000' })).toBe(3000);
});

it.each(['3001', '0', '-5', '2.5', 'abc', '1e3', ' '])('refuses BALL_INTERVAL_MS=%s', (value) => {
  expect(() => ballInterval({ BALL_INTERVAL_MS: value })).toThrow('BALL_INTERVAL_MS');
});

it.each([remote, 'postgresql://user:hunter2@localhost.example.com/db'])(
  'always encrypts and checks the certificate of a remote database',
  (url) => {
    expect(databaseSettings({ DATABASE_URL: url })).toEqual({ url, ssl: { rejectUnauthorized: true } });
    const ca = rootCertificates[0]!;
    const checked = { url, ssl: { rejectUnauthorized: true, ca } };
    expect(databaseSettings({ DATABASE_URL: url, DATABASE_CA_CERT: `${ca}\n` })).toEqual(checked);
    const oneLine = ca.replaceAll('\n', '\\n');
    expect(databaseSettings({ DATABASE_URL: url, DATABASE_CA_CERT: oneLine })).toEqual(checked);
    expect(() => databaseSettings({ DATABASE_URL: url, DATABASE_CA_CERT: 'hunter2' })).toThrow(
      'DATABASE_CA_CERT is not a certificate',
    );
  },
);

const auth = { JWT_SECRET: 'hunter2-'.repeat(4), ADMIN_EMAIL: ' Hunter2@Example.com ', ADMIN_PASSWORD: 'hunter2' };

it('reads the login settings, with the email trimmed and in lower case', () => {
  expect(authSettings(auth)).toEqual({
    jwtSecret: auth.JWT_SECRET, adminEmail: 'hunter2@example.com', adminPassword: 'hunter2',
  });
});

it.each([
  ['JWT_SECRET', undefined], ['JWT_SECRET', ''], ['JWT_SECRET', 'hunter2'.padEnd(31, 'x')],
  ['ADMIN_EMAIL', undefined], ['ADMIN_EMAIL', 'hunter2'],
  ['ADMIN_PASSWORD', undefined], ['ADMIN_PASSWORD', 'hunt2'], ['ADMIN_PASSWORD', 'hunter2'.repeat(19)],
])('refuses %s=%s, naming it without repeating it', (variable, value) => {
  let message = '';
  try {
    authSettings({ ...auth, [variable]: value });
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message).toContain(variable);
  expect(message.toLowerCase()).not.toContain('hunt');
});

const ai = { GEMINI_API_KEY: 'hunter2', GEMINI_RPM: '15', GEMINI_TPM: '250000', GEMINI_RPD: '500' };

it('reads the commentary settings, and needs a batch size only with a key', () => {
  const defaults = { timeoutMs: 90_000, watchedGapMs: 30_000, idleGapMs: 1_200_000 };
  expect(commentarySettings(true, { COMMENTARY_MAX_BATCH: '500' })).toEqual({ maxBatch: 500, ...defaults });
  expect(commentarySettings(false, {})).toMatchObject(defaults);
  expect(commentarySettings(true, { COMMENTARY_MAX_BATCH: '20', COMMENTARY_TIMEOUT_MS: '1', COMMENTARY_WATCHED_GAP_MS: '2', COMMENTARY_IDLE_GAP_MS: '3' }))
    .toEqual({ maxBatch: 20, timeoutMs: 1, watchedGapMs: 2, idleGapMs: 3 });
  for (const value of [undefined, '', '0', '1001', '-5', '5.5', 'many']) {
    expect(() => commentarySettings(true, { COMMENTARY_MAX_BATCH: value })).toThrow('COMMENTARY_MAX_BATCH');
  }
});

it('reads the Gemini settings, and needs none without a key', () => {
  expect(aiSettings({})).toBeNull();
  expect(aiSettings({ ...ai, GEMINI_API_KEY: '' })).toBeNull();
  expect(aiSettings(ai)).toEqual({ apiKey: 'hunter2', model: 'gemini-3.5-flash-lite', rpm: 15, tpm: 250_000, rpd: 500 });
  expect(aiSettings({ ...ai, GEMINI_MODEL: 'other-model' })?.model).toBe('other-model');
});

it.each([
  ['GEMINI_RPM', undefined], ['GEMINI_TPM', ''], ['GEMINI_RPD', undefined],
  ['GEMINI_RPM', '0'], ['GEMINI_TPM', '250,000'], ['GEMINI_RPD', '-1'],
  ['GEMINI_MODEL', '../hunter2'], ['GEMINI_API_KEY', 'hunter2 hunter2'], ['GEMINI_API_KEY', 'hunter2\nx'],
])('refuses %s=%s with a key, naming it without repeating it', (variable, value) => {
  let message = '';
  try {
    aiSettings({ ...ai, [variable]: value });
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message).toContain(variable);
  expect(message).not.toContain('hunter2');
});
