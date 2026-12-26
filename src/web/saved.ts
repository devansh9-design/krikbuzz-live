// Keeps the current match and the last finished one on this device (SPEC 3.14). It only listens to
// the live feed, so if storage is blocked or full, nothing else changes. Like feed.ts, it doesn't
// use React.

import { addBall, newScoreboard, scoreFields } from '../shared/scoreboard.js';
import type { Ball, Match } from '../shared/types.js';
import { getMatchBefore } from './earlier.js';
import type { FeedView } from './feed.js';
import { PAGE_SIZE } from './replay.js';
import { browserStorage, type MatchStorage, type SavedMatch, type SavedMatches } from './storage.js';

/** The least time between two writes. */
const WRITE_GAP_MS = 3000;
const LOAD_GAP_MS = 30_000;

export interface SavedState extends SavedMatches {
  /** What is really stored on this device. Null when nothing is, or it can't be. */
  current: SavedMatch | null;
  /** Null until it is known. It needn't be stored: online, it can also have just been loaded. */
  finished: SavedMatch | null;
}

export const NOTHING_SAVED: SavedState = { current: null, finished: null };

export interface Saved {
  /** Call it for every change of the live match. */
  update(view: FeedView): void;
  stop(): void;
}

const hasEnded = ({ balls }: SavedMatch) => balls.at(-1)?.result != null;

/** The live view of a saved match. */
export function viewOfSaved({ match, balls }: SavedMatch): FeedView {
  const latest = balls.at(-1) ?? null;
  const over = balls.filter((ball) => ball.innings === latest?.innings && ball.over === latest.over);
  return { match, latest, over, balls };
}

/** An earlier match is known only by its balls, which don't say where it was played. */
function finishedMatch(id: Match['id'], balls: readonly Ball[]): Match {
  const first = balls[0]!;
  const last = balls.at(-1)!;
  return {
    id, ...scoreFields(balls.reduce(addBall, newScoreboard())),
    team1: first.battingTeam, team2: last.battingTeam, battingTeam: last.battingTeam, venue: null,
    status: 'completed', mode: 'simulation', matchStartSeq: first.seq, lastSeq: last.seq, lastResult: last.result,
  };
}

export function startSaved({ origin, onChange, storage = browserStorage, writeGapMs = WRITE_GAP_MS, loadGapMs = LOAD_GAP_MS }: {
  origin: string;
  onChange(state: SavedState): void;
  storage?: MatchStorage;
  writeGapMs?: number;
  loadGapMs?: number;
}): Saved {
  let state = NOTHING_SAVED;
  /** The live match, which may not have been written yet. */
  let live: SavedMatch | null = null;
  let lastWriteAt = -Infinity;
  let lastLoadAt = -Infinity;
  let isWriting = false;
  let isWanted = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;

  function show(change: Partial<SavedState>): void {
    if (stopped) return;
    state = { ...state, ...change };
    onChange(state);
  }

  /** Follows directly before the live match. After a database restore, an old copy doesn't. */
  const isBefore = (each: SavedMatch | null): each is SavedMatch =>
    each !== null && hasEnded(each) && each.balls.at(-1)!.seq === live!.match.matchStartSeq - 1;

  // Nothing waits for this but the writes, and none of them matters to the live page.
  const ready = storage.read().then((stored) => {
    if (live) {
      if (!state.finished) show({ finished: [stored.finished, stored.current].find(isBefore) ?? null });
    } else show(stored);
  }).catch(() => undefined);

  async function loadFinished(startSeq: number): Promise<void> {
    lastLoadAt = Date.now();
    try {
      const balls = await getMatchBefore(origin, live!.match.id, startSeq, PAGE_SIZE);
      if (stopped || live!.match.matchStartSeq !== startSeq || !balls.at(-1)?.result) return;
      show({ finished: { match: finishedMatch(live!.match.id, balls), balls, savedAt: Date.now() } });
      write();
    } catch {
      // A later ball tries again.
    }
  }

  /** At most one write in each gap, always with the newest state. */
  function write(): void {
    isWanted = true;
    if (isWriting || timer !== undefined || stopped) return;
    timer = setTimeout(() => void writeNow(), Math.max(0, lastWriteAt + writeGapMs - Date.now()));
  }

  async function writeNow(): Promise<void> {
    timer = undefined;
    isWriting = true;
    await ready;
    isWanted = false;
    lastWriteAt = Date.now();
    const current = live!;
    if (!state.finished && current.match.matchStartSeq > 1 && Date.now() >= lastLoadAt + loadGapMs) {
      void loadFinished(current.match.matchStartSeq);
    }
    try {
      await storage.write({ current, finished: state.finished });
      show({ current });
    } catch {
      // Blocked or full. What was stored before is still there, because a write is all or nothing.
    }
    isWriting = false;
    if (isWanted) write();
  }

  return {
    update({ match, balls }) {
      if (stopped || (live?.match.matchStartSeq === match.matchStartSeq && live.balls === balls)) return;
      const before = live;
      live = { match, balls, savedAt: Date.now() };
      if (before?.match.matchStartSeq !== match.matchStartSeq) {
        const finished = [before, state.finished, state.current].find(isBefore) ?? null;
        lastLoadAt = -Infinity;
        if (finished !== state.finished) show({ finished });
      }
      write();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
