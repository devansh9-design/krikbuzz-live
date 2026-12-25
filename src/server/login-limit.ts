const MAX_FAILURES = 10;
const WINDOW_MS = 15 * 60 * 1000;
const CLEAR_EVERY_MS = 60 * 1000;

export type Attempt =
  | { allowed: true; /** Call it unless the password was wrong. */ forget(): void }
  | { allowed: false; retryAfterSeconds: number };

/**
 * Allows 10 failed logins in any 15 minutes for each key. An attempt counts as failed from the
 * moment it starts, so requests sent together can't all pass before the first one fails.
 */
export function createLoginLimit(now: () => number = Date.now) {
  /** When each counted attempt started, oldest first. */
  const attempts = new Map<string, { at: number }[]>();
  let clearedAt = now();

  const recent = (key: string) =>
    (attempts.get(key) ?? []).filter(({ at }) => at > now() - WINDOW_MS);

  function save(key: string, list: { at: number }[]): void {
    if (list.length > 0) attempts.set(key, list);
    else attempts.delete(key);
  }

  return {
    start(key: string): Attempt {
      if (now() - clearedAt >= CLEAR_EVERY_MS) {
        clearedAt = now();
        for (const old of attempts.keys()) save(old, recent(old));
      }
      const counted = recent(key);
      if (counted.length >= MAX_FAILURES) {
        const wait = counted[0]!.at + WINDOW_MS - now();
        return { allowed: false, retryAfterSeconds: Math.ceil(wait / 1000) };
      }
      const attempt = { at: now() };
      save(key, [...counted, attempt]);
      return {
        allowed: true,
        forget: () => save(key, recent(key).filter((other) => other !== attempt)),
      };
    },
    /** How many keys are in memory. */
    size: () => attempts.size,
  };
}
