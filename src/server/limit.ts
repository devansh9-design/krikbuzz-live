// The pool has 5 connections. Everything except the two match timers shares this limit of 3,
// so each match centre's next ball always finds one free.

const MAX_AT_ONCE = 3;
/** Saving a prediction locks the match row, so many at once would hold up the ball. */
const MAX_SAVES_AT_ONCE = 2;

/**
 * Runs the task when there is a place for it. A task must use one connection at a time, and
 * must never wait for this limit itself: tasks holding every place would then wait forever.
 */
export type Limit = <T>(task: () => Promise<T>, kind?: 'read' | 'save') => Promise<T>;

export function createLimit(most = MAX_AT_ONCE, mostSaves = MAX_SAVES_AT_ONCE): Limit {
  let running = 0;
  let saving = 0;
  /** In order of arrival. A save that must wait lets later reads pass. */
  const waiting: { isSave: boolean; start(): void }[] = [];

  function startWaiting(): void {
    while (running < most) {
      const index = waiting.findIndex(({ isSave }) => !isSave || saving < mostSaves);
      if (index < 0) return;
      const [next] = waiting.splice(index, 1);
      running++;
      if (next!.isSave) saving++;
      next!.start();
    }
  }

  return async (task, kind = 'read') => {
    const isSave = kind === 'save';
    // One wait covers both limits, so a save never holds one place while waiting for another.
    await new Promise<void>((start) => {
      waiting.push({ isSave, start });
      startWaiting();
    });
    try {
      return await task();
    } finally {
      running--;
      if (isSave) saving--;
      startWaiting();
    }
  };
}
