// Two matches in IndexedDB. It knows nothing of the page: saved.ts decides what to keep and when.

import type { Ball, Match } from '../shared/types.js';

export interface SavedMatch {
  /** With its score. */
  match: Match;
  /** Every ball so far, oldest first. */
  balls: readonly Ball[];
  /** When this device last heard of a change, in milliseconds. */
  savedAt: number;
}

export interface SavedMatches {
  current: SavedMatch | null;
  /** The match that ended just before it. */
  finished: SavedMatch | null;
}

/** Both fail when the browser blocks storage or has no room. */
export interface MatchStorage {
  read(): Promise<SavedMatches>;
  /** Replaces both, so nothing older is ever left. */
  write(matches: SavedMatches): Promise<void>;
}

const DATABASE = 'krikbuzz';
const STORE = 'matches';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // Reading `indexedDB` alone can throw.
    const request = indexedDB.open(DATABASE, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Opened each time, because a phone can close a connection that is left open. */
async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => () => T): Promise<T> {
  const database = await open();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE, mode);
      const result = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(result());
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

const matchOrNull = (value: unknown): SavedMatch | null => {
  const { match, balls, savedAt } = (value ?? {}) as Partial<SavedMatch>;
  return match && Array.isArray(balls) && typeof savedAt === 'number' ? { match, balls, savedAt } : null;
};

export const browserStorage: MatchStorage = {
  read: () => run('readonly', (store) => {
    const current = store.get('current');
    const finished = store.get('finished');
    return () => ({ current: matchOrNull(current.result), finished: matchOrNull(finished.result) });
  }),
  write: ({ current, finished }) => run('readwrite', (store) => {
    store.put(current, 'current');
    store.put(finished, 'finished');
    return () => undefined;
  }),
};
