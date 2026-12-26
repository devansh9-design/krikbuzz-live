import { messageOf } from './api.js';

/** Loads one thing. A newer load replaces an older one, and a failed one is tried again. */
export function createLoader<T>(
  retryDelaysMs: readonly number[],
  load: () => Promise<T>,
  loaded: (value: T) => void,
  failed: (message: string) => void,
) {
  let latest = 0;
  let failures = 0;
  let isLoading = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function start(): Promise<void> {
    cancel();
    const own = latest;
    isLoading = true;
    try {
      const value = await load();
      if (own !== latest) return;
      isLoading = false;
      failures = 0;
      loaded(value);
    } catch (error) {
      if (own !== latest) return;
      isLoading = false;
      failed(`${messageOf(error)} Trying again…`);
      timer = setTimeout(start, retryDelaysMs[Math.min(failures++, retryDelaysMs.length - 1)]);
    }
  }

  function cancel(): void {
    latest++;
    isLoading = false;
    clearTimeout(timer);
  }

  return { start: () => void start(), cancel, isLoading: () => isLoading };
}
