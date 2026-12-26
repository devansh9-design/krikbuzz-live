// Keeps the chat up to date. Like feed.ts, it doesn't use React, so the tests run exactly this
// code against a real server.

import type { ChatMessage } from '../shared/types.js';
import { getChat } from './api.js';
import { RETRY_DELAYS_MS } from './feed.js';
import { createLoader } from './loader.js';

/** As many as the server returns. If it returns fewer, there are no older ones. */
const HISTORY = 50;
/** A page left open keeps only this many. */
const MAX_KEPT = 300;

export interface ChatState {
  /** In order, each once. Null until they have loaded. */
  messages: ChatMessage[] | null;
  error: string | null;
}

export const NO_CHAT: ChatState = { messages: null, error: null };

export interface ChatFeed {
  /** Call it each time the live connection has opened, because chat isn't replayed over it. */
  reload(): void;
  /** Adds a live message, or one that this page has sent. */
  add(message: ChatMessage): void;
  stop(): void;
}

export function startChat({ origin, matchId, onChange, retryDelaysMs = RETRY_DELAYS_MS }: {
  origin: string;
  matchId: string;
  onChange(state: ChatState): void;
  retryDelaysMs?: readonly number[];
}): ChatFeed {
  const byId = new Map<number, ChatMessage>();
  let hasLoaded = false;
  let error: string | null = null;
  let stopped = false;

  function show(): void {
    if (stopped) return;
    const messages = [...byId.values()].sort((a, b) => a.id - b.id).slice(-MAX_KEPT);
    byId.clear();
    for (const message of messages) byId.set(message.id, message);
    onChange({ messages: hasLoaded ? messages : null, error });
  }

  const loader = createLoader(
    retryDelaysMs,
    () => getChat(origin, matchId),
    (history) => {
      // If more were missed than the server returns, keeping the older ones would hide a gap.
      const oldest = history[0]?.id ?? 0;
      if (history.length >= HISTORY) for (const id of byId.keys()) if (id < oldest) byId.delete(id);
      for (const message of history) byId.set(message.id, message);
      hasLoaded = true;
      error = null;
      show();
    },
    (message) => {
      error = message;
      show();
    },
  );

  return {
    reload: loader.start,
    add(message) {
      byId.set(message.id, message);
      show();
    },
    stop() {
      stopped = true;
      loader.cancel();
    },
  };
}
