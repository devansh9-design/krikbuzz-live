// Keeps the leaderboard and the fan's own predictions up to date. Like feed.ts, it doesn't use
// React, so the tests run exactly this code against a real server.

import type { LeaderboardEntry, Prediction, PredictionsResponse } from '../shared/types.js';
import { getLeaderboard, getPredictions, messageOf } from './api.js';
import { RETRY_DELAYS_MS } from './feed.js';
import { getToken, subscribe } from './session.js';

/** After an over, every open page reloads. Spreading that out keeps the server free for balls. */
const SPREAD_MS = 1000;

export interface ResultsState {
  /** Null until it has loaded. */
  leaderboard: LeaderboardEntry[] | null;
  leaderboardError: string | null;
  /** Null until they have loaded, and when logged out. */
  mine: PredictionsResponse | null;
  mineError: string | null;
}

export interface ResultsOptions {
  origin: string;
  matchId: string;
  onChange(state: ResultsState): void;
  spreadMs?: number;
  retryDelaysMs?: readonly number[];
}

export interface Results {
  /** Reloads both now. */
  reload(): void;
  /** Reloads both at a random moment within the next second. */
  reloadSoon(): void;
  /** Shows a prediction that the server has just accepted. */
  add(prediction: Prediction): void;
  stop(): void;
}

export const NO_RESULTS: ResultsState = {
  leaderboard: null, leaderboardError: null, mine: null, mineError: null,
};

export function startResults(options: ResultsOptions): Results {
  const { origin, matchId, onChange, spreadMs = SPREAD_MS, retryDelaysMs = RETRY_DELAYS_MS } = options;
  let state = NO_RESULTS;
  let soon: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  function show(change: Partial<ResultsState>): void {
    if (stopped) return;
    state = { ...state, ...change };
    onChange(state);
  }

  /** Loads one thing. A newer load replaces an older one, and a failed one is tried again. */
  function loader<T>(load: () => Promise<T>, loaded: (value: T) => void, failed: (message: string) => void) {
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

  const leaderboard = loader(
    () => getLeaderboard(origin, matchId),
    (entries) => show({ leaderboard: entries, leaderboardError: null }),
    (leaderboardError) => show({ leaderboardError }),
  );
  const mine = loader(
    () => getPredictions(origin, matchId),
    (predictions) => show({ mine: predictions, mineError: null }),
    (mineError) => show({ mineError }),
  );

  function reload(): void {
    clearTimeout(soon);
    soon = undefined;
    leaderboard.start();
    if (token) mine.start();
  }

  let token = getToken();
  const unsubscribe = subscribe(() => {
    if (getToken() === token) return;
    token = getToken();
    // Another fan's predictions must never stay on screen.
    mine.cancel();
    show({ mine: null, mineError: null });
    if (token) reload();
  });

  reload();

  return {
    reload,
    reloadSoon() {
      // One that is still waiting will load this over's points too.
      soon ??= setTimeout(reload, Math.random() * spreadMs);
    },
    add(prediction) {
      if (state.mine) {
        const others = state.mine.predictions.filter(({ id }) => id !== prediction.id);
        show({ mine: { ...state.mine, predictions: [prediction, ...others] } });
      }
      // A load that began earlier may not include it.
      if (!state.mine || mine.isLoading()) mine.start();
    },
    stop() {
      stopped = true;
      unsubscribe();
      clearTimeout(soon);
      leaderboard.cancel();
      mine.cancel();
    },
  };
}
