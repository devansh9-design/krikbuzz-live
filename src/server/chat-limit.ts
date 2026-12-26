interface Rule {
  most: number;
  windowMs: number;
}
const CHAT: Rule = { most: 5, windowMs: 10_000 };
/** Questions to "Ask the match" (SPEC 3.11). */
export const ASK: Rule = { most: 10, windowMs: 60_000 };
/** Large full downloads of the history, for each address (SPEC 3.3). */
export const DOWNLOADS: Rule = { most: 30, windowMs: 60 * 60_000 };
/** How long a response may take, for telling a fan when to try again before it is sent. */
const LONGEST_RESPONSE_MS = 3_000;
const CLEAR_EVERY_MS = 60_000;

interface Counted {
  startedAt: number;
  /** Null until its response is sent. */
  sentAt: number | null;
}

export type FanAttempt =
  | { allowed: true; /** Call it when the response is sent. The last call counts. */ sent(): void }
  | { allowed: false; retryAfterSeconds: number };

/**
 * Allows 5 messages for each fan. One counts from its arrival until 10 s after its response is
 * sent, so slow moderation can't use up the window and let a sixth through (SPEC 3.10).
 */
export const createChatLimit = (now?: () => number) => createFanLimit(CHAT, now);

/** An attempt counts from its start until `windowMs` after sent() is called. */
export function createFanLimit({ most, windowMs }: Rule, now: () => number = Date.now) {
  const attempts = new Map<string, Counted[]>();
  let clearedAt = now();

  const stillCounted = (fan: string) =>
    (attempts.get(fan) ?? []).filter(({ sentAt }) => sentAt === null || sentAt + windowMs > now());

  /** For one still being checked, on the long side. */
  const endOf = ({ startedAt, sentAt }: Counted) =>
    (sentAt ?? Math.max(now(), startedAt + LONGEST_RESPONSE_MS)) + windowMs;

  return {
    start(fan: string): FanAttempt {
      if (now() - clearedAt >= CLEAR_EVERY_MS) {
        clearedAt = now();
        for (const each of attempts.keys()) {
          const left = stillCounted(each);
          if (left.length > 0) attempts.set(each, left);
          else attempts.delete(each);
        }
      }
      const counted = stillCounted(fan);
      if (counted.length >= most) {
        const wait = Math.min(...counted.map(endOf)) - now();
        return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil(wait / 1000)) };
      }
      const attempt: Counted = { startedAt: now(), sentAt: null };
      attempts.set(fan, [...counted, attempt]);
      return { allowed: true, sent: () => void (attempt.sentAt = now()) };
    },
    /** How many fans are in memory. */
    size: () => attempts.size,
  };
}
