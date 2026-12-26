// Keeps the leaderboard and the fan's own predictions up to date. Like feed.ts, it doesn't use
// React, so the tests run exactly this code against a real server.

import type { LeaderboardEntry, Prediction, PredictionsResponse } from '../shared/types.js';
import { getLeaderboard, getPredictions } from './api.js';
import { RETRY_DELAYS_MS } from './feed.js';
import { createLoader } from './loader.js';
import { getToken, getUserId, subscribe } from './session.js';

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

  const leaderboard = createLoader(
    retryDelaysMs,
    () => getLeaderboard(origin, matchId, getUserId()),
    (entries) => show({ leaderboard: entries, leaderboardError: null }),
    (leaderboardError) => show({ leaderboardError }),
  );
  const mine = createLoader(
    retryDelaysMs,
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
    // The leaderboard has the fan's own row, so it changes with the login too.
    reload();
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
