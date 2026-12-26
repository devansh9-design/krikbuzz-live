// The web app's stored login and its API calls, with a stand-in for the browser's storage.

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getBallsAfter, getPredictions, logIn } from '../src/web/api.js';
import { clearSession, getSession, getToken, getUserId, loadSession, saveSession } from '../src/web/session.js';

const DAY = 24 * 3600 * 1000;
let stored: Map<string, string>;

const tokenFor = (ms: number) =>
  `h.${Buffer.from(JSON.stringify({ sub: 'x', exp: (Date.now() + ms) / 1000 })).toString('base64url')}.s`;
const login = (ms = 7 * DAY) => ({
  token: tokenFor(ms),
  user: { id: 'x', email: 'asha@example.com', name: 'Asha', role: 'fan' as const },
});

beforeEach(() => {
  vi.useFakeTimers();
  stored = new Map();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
    removeItem: (key: string) => stored.delete(key),
  });
});
afterEach(() => {
  clearSession();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('keeps the token under krikbuzz_token, with only the name and role beside it', () => {
  const details = login();
  saveSession(details);
  expect(stored.get('krikbuzz_token')).toBe(details.token);
  expect([...stored.keys()].sort()).toEqual(['krikbuzz_token', 'krikbuzz_user']);
  expect(JSON.parse(stored.get('krikbuzz_user')!)).toEqual({ name: 'Asha', role: 'fan' });
  loadSession(); // as when the page is opened again
  expect(getSession()).toEqual({ name: 'Asha', role: 'fan' });
});

it('clears both on logout', () => {
  saveSession(login());
  clearSession();
  expect([getSession(), stored.size]).toEqual([null, 0]);
});

it('clears both at the moment the token expires, and when opened after that', () => {
  saveSession(login());
  vi.advanceTimersByTime(7 * DAY - 1000);
  expect(getSession()).not.toBeNull();
  vi.advanceTimersByTime(2000);
  expect([getSession(), stored.size]).toEqual([null, 0]);

  const { token } = login(-1000);
  stored.set('krikbuzz_token', token).set('krikbuzz_user', '{"name":"Asha","role":"fan"}');
  loadSession();
  expect([getSession(), stored.size]).toEqual([null, 0]);
});

it('clears both on a 401, but not on another error', async () => {
  const answer = (status: number) =>
    vi.stubGlobal('fetch', async () => new Response('{"error":{"code":"x","message":"No."}}', { status }));
  saveSession(login());
  answer(500);
  await expect(getBallsAfter('http://x', 'demo', 0)).rejects.toThrow('No.');
  expect(getSession()).not.toBeNull();
  answer(401);
  await expect(logIn('http://x', { email: 'a', password: 'b' })).rejects.toThrow('No.');
  expect([getSession(), stored.size]).toEqual([null, 0]);
});

it.each(['', 'a.b.c', 'null'])('ignores a damaged token: "%s"', (token) => {
  stored.set('krikbuzz_token', token).set('krikbuzz_user', '{"name":"Asha","role":"fan"}');
  loadSession();
  expect([getSession(), stored.size]).toEqual([null, 0]);
});

it('works until the page is closed when the browser blocks storage', () => {
  const blocked = () => {
    throw new Error('blocked');
  };
  vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
  loadSession();
  expect(getSession()).toBeNull();
  saveSession(login());
  expect(getSession()).toEqual({ name: 'Asha', role: 'fan' });
});

it('keeps the token in memory when the browser blocks storage, until logout', () => {
  const blocked = () => {
    throw new Error('blocked');
  };
  vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked, removeItem: blocked });
  const details = login();
  saveSession(details);
  loadSession(); // as when another tab changes something
  expect([getToken(), getUserId()]).toEqual([details.token, 'x']);
  expect(getSession()).not.toBeNull();
  clearSession();
  expect([getToken(), getUserId()]).toEqual([null, null]);
});

it('keeps a login that was made while an older one was being refused', async () => {
  const [old, fresh] = [login(), login(DAY)];
  let answer = (_: Response) => {};
  vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => (answer = resolve)));
  saveSession(old);
  const request = getPredictions('http://x', 'demo');
  saveSession(fresh);
  answer(new Response('{"error":{"code":"unauthorized","message":"No."}}', { status: 401 }));
  await expect(request).rejects.toThrow('No.');
  expect(getToken()).toBe(fresh.token);
});
