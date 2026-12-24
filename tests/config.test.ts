import { expect, it } from 'vitest';
import { ballInterval, databaseUrl, testDatabaseUrl } from '../src/server/config.js';

const main = 'postgresql://user:hunter2@localhost:5432/krikbuzz_dev';
const test = 'postgresql://user:hunter2@localhost:5432/krikbuzz_test';

it('accepts two separate local databases', () => {
  expect(databaseUrl({ DATABASE_URL: main })).toBe(main);
  expect(testDatabaseUrl({ DATABASE_URL: main, TEST_DATABASE_URL: test })).toBe(test);
});

it.each([
  ['missing', undefined],
  ['empty', ''],
  ['not a URL', 'hunter2'],
  ['another protocol', 'mysql://user:hunter2@localhost/db'],
  ['a remote host', 'postgresql://user:hunter2@db.example.com/krikbuzz'],
  ['a host that only starts like a local one', 'postgresql://user:hunter2@localhost.example.com/db'],
  ['a parameter that changes the host', `${main}?host=db.example.com`],
  ['no database name', 'postgresql://user:hunter2@localhost'],
])('refuses a DATABASE_URL that is %s, without repeating it', (_reason, value) => {
  let message = '';
  try {
    databaseUrl({ DATABASE_URL: value });
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message).toContain('DATABASE_URL');
  expect(message).not.toContain('hunter2');
});

it.each([
  ['missing', undefined, main],
  ['not marked as a test database', 'postgresql://localhost/krikbuzz_latest', main],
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
