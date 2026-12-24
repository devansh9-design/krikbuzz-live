/** Resolves after `ms`, or at once when the signal is aborted. */
export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) return resolve();
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal?.addEventListener('abort', done);
  });
}

const FIRST_DELAY_MS = 250;
const MAX_DELAY_MS = 10_000;

/** How long to wait after a failure: 0.25 s, doubling up to 10 s. */
export const backoff = (earlierFailures: number): number =>
  Math.min(MAX_DELAY_MS, FIRST_DELAY_MS * 2 ** earlierFailures);
