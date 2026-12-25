import { expect, it } from 'vitest';
import { createLoginLimit } from '../src/server/login-limit.js';

const MINUTE = 60_000;

it('frees each attempt 15 minutes after it was made', () => {
  let now = 0;
  const limit = createLoginLimit(() => now);
  for (let n = 0; n < 10; n++) {
    expect(limit.start('a').allowed).toBe(true);
    now += MINUTE;
  }
  expect(limit.start('a')).toEqual({ allowed: false, retryAfterSeconds: 5 * 60 });
  now = 15 * MINUTE - 1;
  expect(limit.start('a')).toEqual({ allowed: false, retryAfterSeconds: 1 });
  now = 15 * MINUTE;
  expect(limit.start('a').allowed).toBe(true);
  expect(limit.start('a')).toEqual({ allowed: false, retryAfterSeconds: 60 });
});

it('forgets only the attempt that succeeded', () => {
  const limit = createLoginLimit(() => 0);
  const attempts = Array.from({ length: 10 }, () => limit.start('a'));
  const last = attempts[9]!;
  if (last.allowed) {
    last.forget();
    last.forget();
  }
  expect(limit.start('a').allowed).toBe(true);
  expect(limit.start('a').allowed).toBe(false);
});

it('clears old entries from memory', () => {
  let now = 0;
  const limit = createLoginLimit(() => now);
  for (let n = 0; n < 1000; n++) limit.start(`email ${n}`);
  expect(limit.size()).toBe(1000);
  now = 16 * MINUTE;
  limit.start('new');
  expect(limit.size()).toBe(1);
  const attempt = limit.start('once');
  if (attempt.allowed) attempt.forget();
  expect(limit.size()).toBe(1);
});
