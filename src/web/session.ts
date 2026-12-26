// Who is logged in, kept in memory and in localStorage. The name and role are for display only: the server
// decides what a user may do from its own database.

import type { AuthResponse, User } from '../shared/types.js';

const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';

export type Session = Pick<User, 'name' | 'role'>;

let current: Session | null = null;
let currentToken: string | null = null;
/** The browser refused to store this login, so what is stored says nothing about it. */
let isOnlyInMemory = false;
let expiryTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(session: Session | null, token: string | null): void {
  current = session;
  currentToken = token;
  for (const listener of listeners) listener();
}

export const getSession = (): Session | null => current;

export const getToken = (): string | null => currentToken;

/** To find the user's own row. The server never relies on it. */
export const getUserId = (): string | null => (currentToken ? contentsOf(currentToken).sub : null);

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Reads what is stored: when the page opens, and when another tab logs in or out. */
export function loadSession(): void {
  if (isOnlyInMemory) return;
  clearTimeout(expiryTimer);
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const { name, role } = JSON.parse(localStorage.getItem(USER_KEY) ?? 'null') as Session;
    const timeLeft = expiryOf(token!) - Date.now();
    if (timeLeft > 0 && name && role) {
      expiryTimer = setTimeout(clearSession, timeLeft);
      return set({ name, role }, token);
    }
  } catch {
    // Nothing is stored, it is damaged, or the browser blocks storage.
  }
  clearSession();
}

export function saveSession({ token, user: { name, role } }: AuthResponse): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(USER_KEY, JSON.stringify({ name, role }));
    isOnlyInMemory = false;
  } catch {
    // Storage is blocked or full, so this login lasts until the page is closed.
    forgetStored();
    isOnlyInMemory = true;
  }
  clearTimeout(expiryTimer);
  expiryTimer = setTimeout(clearSession, expiryOf(token) - Date.now());
  set({ name, role }, token);
}

export function clearSession(): void {
  clearTimeout(expiryTimer);
  forgetStored();
  isOnlyInMemory = false;
  set(null, null);
}

function forgetStored(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  } catch {
    // The browser blocks storage, so nothing was stored.
  }
}

/** When a token expires, in milliseconds. */
const expiryOf = (token: string): number => contentsOf(token).exp * 1000;

/** A token's middle part is JSON in base64url. */
function contentsOf(token: string): { sub: string; exp: number } {
  const payload = token.split('.')[1]!.replaceAll('-', '+').replaceAll('_', '/');
  return JSON.parse(atob(payload));
}
