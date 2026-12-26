import { expect, it } from 'vitest';
import { createChatLimit, type ChatAttempt } from '../src/server/chat-limit.js';

const sent = (attempt: ChatAttempt) => {
  if (!attempt.allowed) throw new Error('refused');
  attempt.sent();
};

it('counts each message until 10 s after its response, for each fan alone', () => {
  let now = 1000;
  const limit = createChatLimit(() => now);
  for (let n = 0; n < 5; n++) {
    const attempt = limit.start('asha');
    now += 2000;
    sent(attempt);
  }
  // Responses were sent at 3, 5, 7, 9 and 11 s.
  expect(limit.start('asha')).toEqual({ allowed: false, retryAfterSeconds: 2 });
  expect(limit.start('ravi').allowed).toBe(true);
  now = 12_999;
  expect(limit.start('asha')).toEqual({ allowed: false, retryAfterSeconds: 1 });
  now = 13_000;
  sent(limit.start('asha'));
  expect(limit.start('asha').allowed).toBe(false);
});

it('errs on the long side while messages are still being checked', () => {
  let now = 0;
  const limit = createChatLimit(() => now);
  const first = limit.start('asha');
  for (let n = 0; n < 4; n++) limit.start('asha');
  expect(limit.start('asha')).toEqual({ allowed: false, retryAfterSeconds: 13 });
  now = 60_000;
  expect(limit.start('asha')).toEqual({ allowed: false, retryAfterSeconds: 10 });
  sent(first);
  now = 70_000;
  expect(limit.start('asha').allowed).toBe(true);
});

it('forgets fans who have stopped sending', () => {
  let now = 0;
  const limit = createChatLimit(() => now);
  for (let n = 0; n < 100; n++) sent(limit.start(`fan ${n}`));
  const waiting = limit.start('waiting');
  expect(limit.size()).toBe(101);
  now = 60_000;
  limit.start('new');
  expect(limit.size()).toBe(2);
  sent(waiting);
});
