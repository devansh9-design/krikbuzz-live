// Who is logged in, kept in localStorage. The name and role are for display only: the server
// decides what a user may do from its own database.

import type { AuthResponse, User } from '../shared/types.js';

const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';

export type Session = Pick<User, 'name' | 'role'>;

let current: Session | null = null;
let expiryTimer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(session: Session | null): void {
  current = session;
  for (const listener of listeners) listener();
}

export const getSession = (): Session | null => current;

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Reads what is stored: when the page opens, and when another tab logs in or out. */
export function loadSession(): void {
  clearTimeout(expiryTimer);
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const { name, role } = JSON.parse(localStorage.getItem(USER_KEY) ?? 'null') as Session;
    const timeLeft = expiryOf(token!) - Date.now();
    if (timeLeft > 0 && name && role) {
      expiryTimer = setTimeout(clearSession, timeLeft);
      return set({ name, role });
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
  } catch {
    // Storage is blocked or full, so this login lasts until the page is closed.
  }
  clearTimeout(expiryTimer);
  expiryTimer = setTimeout(clearSession, expiryOf(token) - Date.now());
  set({ name, role });
}

export function clearSession(): void {
  clearTimeout(expiryTimer);
  try {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
  } catch {
    // The browser blocks storage, so nothing was stored.
  }
  set(null);
}

/** When a token expires, in milliseconds. Its middle part is JSON in base64url. */
function expiryOf(token: string): number {
  const payload = token.split('.')[1]!.replaceAll('-', '+').replaceAll('_', '/');
  return (JSON.parse(atob(payload)) as { exp: number }).exp * 1000;
}
