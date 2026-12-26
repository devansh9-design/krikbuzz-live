const MAX_ATTEMPTS = 5;
const WINDOW_MS = 10_000;
/** How long a response may take, for telling a fan when to try again before it is sent. */
const LONGEST_RESPONSE_MS = 3_000;
const CLEAR_EVERY_MS = 60_000;

interface Counted {
  startedAt: number;
  /** Null until its response is sent. */
  sentAt: number | null;
}

export type ChatAttempt =
  | { allowed: true; /** Call it when the response is sent. The last call counts. */ sent(): void }
  | { allowed: false; retryAfterSeconds: number };

/**
 * Allows 5 messages for each fan. One counts from its arrival until 10 s after its response is
 * sent, so slow moderation can't use up the window and let a sixth through (SPEC 3.10).
 */
export function createChatLimit(now: () => number = Date.now) {
  const attempts = new Map<string, Counted[]>();
  let clearedAt = now();

  const stillCounted = (fan: string) =>
    (attempts.get(fan) ?? []).filter(({ sentAt }) => sentAt === null || sentAt + WINDOW_MS > now());

  /** For one still being checked, on the long side. */
  const endOf = ({ startedAt, sentAt }: Counted) =>
    (sentAt ?? Math.max(now(), startedAt + LONGEST_RESPONSE_MS)) + WINDOW_MS;

  return {
    start(fan: string): ChatAttempt {
      if (now() - clearedAt >= CLEAR_EVERY_MS) {
        clearedAt = now();
        for (const each of attempts.keys()) {
          const left = stillCounted(each);
          if (left.length > 0) attempts.set(each, left);
          else attempts.delete(each);
        }
      }
      const counted = stillCounted(fan);
      if (counted.length >= MAX_ATTEMPTS) {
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
