import { afterEach, expect, it } from 'vitest';
import { openStore } from '../src/server/store.js';
import type { FeedView } from '../src/web/feed.js';
import { startSaved, type Saved, type SavedState } from '../src/web/saved.js';
import type { MatchStorage, SavedMatches } from '../src/web/storage.js';
import { savedText } from '../src/web/connection.js';
import type { Ball, Match } from '../src/shared/types.js';
import { newTestPool, bowlNext, pause, startHub, until, wipe } from './helpers.js';

const pool = newTestPool();
const cleanups: (() => unknown)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

function memory(kept: SavedMatches = { current: null, finished: null }) {
  const writes: { at: number; matches: SavedMatches }[] = [];
  const storage: MatchStorage = {
    read: async () => kept,
    write: async (matches) => void writes.push({ at: Date.now(), matches }),
  };
  return { storage, writes };
}

const ball = (seq: number, result: string | null = null) =>
  ({ seq, result, innings: 1, over: 1, ball: 1, runs: 0, legalBall: true, wicket: false, battingTeam: 'A' }) as Ball;
/** A match that starts at `start` and has balls up to `end`. */
function viewOf(start: number, end: number, hasEnded = false): FeedView {
  const balls = Array.from({ length: end - start + 1 }, (_, index) => ball(start + index, hasEnded && start + index === end ? 'A won' : null));
  return { match: { id: 'demo', matchStartSeq: start } as Match, latest: balls.at(-1) ?? null, over: [], balls };
}
const seqs = (matches: SavedMatches | undefined, which: 'current' | 'finished') =>
  matches?.[which] && [matches[which].balls[0]?.seq, matches[which].balls.at(-1)?.seq];

function start(options: Partial<Parameters<typeof startSaved>[0]>): { saved: Saved; states: SavedState[] } {
  const states: SavedState[] = [];
  const saved = startSaved({ origin: 'http://localhost:1', onChange: (state) => states.push(state), writeGapMs: 100, ...options });
  cleanups.push(saved.stop);
  return { saved, states };
}

it('writes at most once in each gap, and always ends with the newest ball', async () => {
  const { storage, writes } = memory();
  const { saved } = start({ storage });
  for (let last = 1; last <= 60; last++) {
    saved.update(viewOf(1, last));
    await pause(5);
  }
  await until(() => seqs(writes.at(-1)?.matches, 'current')?.[1] === 60, 'the last write');
  await pause(150);
  const gaps = writes.slice(1).map(({ at }, index) => at - writes[index]!.at);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(95);
  expect(writes.length).toBeLessThan(12);
  const count = writes.length;
  const same = viewOf(1, 61);
  saved.update(same);
  saved.update({ ...same });
  await pause(250);
  expect(writes.length).toBe(count + 1);
});

it('keeps the match that has just ended, with its last ball, and nothing older', async () => {
  const { storage, writes } = memory();
  const { saved } = start({ storage });
  // All within one gap, so the last ball of each match would be lost if only the newest state counted.
  saved.update(viewOf(1, 9));
  saved.update(viewOf(1, 10, true));
  saved.update(viewOf(11, 11));
  await until(() => writes.length > 0 && seqs(writes.at(-1)!.matches, 'finished') !== null, 'the finished match');
  expect(seqs(writes.at(-1)!.matches, 'finished')).toEqual([1, 10]);
  saved.update(viewOf(11, 20, true));
  saved.update(viewOf(21, 20));
  await until(() => writes.at(-1)!.matches.current!.match.matchStartSeq === 21, 'the third match');
  expect(seqs(writes.at(-1)!.matches, 'finished')).toEqual([11, 20]);
});

it('uses what is stored only if it really is the match before', async () => {
  const stored = (start: number, end: number, hasEnded: boolean) => ({ match: viewOf(start, end).match, balls: viewOf(start, end, hasEnded).balls, savedAt: 1 });
  // The one that was being followed ended since then, was cut short, or is from before a database restore.
  for (const [current, wanted] of [[stored(11, 20, true), [11, 20]], [stored(11, 15, false), null], [stored(500, 600, true), null]] as const) {
    const { storage, writes } = memory({ current, finished: stored(1, 10, true) });
    const { saved, states } = start({ storage });
    await until(() => states.length > 0, 'what is stored');
    expect(seqs(states[0], 'current')?.[0]).toBe(current.balls[0]!.seq);
    saved.update(viewOf(21, 22));
    await until(() => writes.length > 0, 'a write');
    expect(seqs(writes[0]!.matches, 'finished')).toEqual(wanted);
  }
});

it('loads the match before the current one if it was never followed here', async () => {
  await wipe(pool);
  const store = await openStore(pool);
  let end: Ball;
  do end = await bowlNext(store); while (!end.result);
  const second = end.seq + 1;
  do end = await bowlNext(store); while (!end.result);
  const { port, stop } = await startHub(store);
  cleanups.push(stop);
  const { storage, writes } = memory();
  const { saved } = start({ origin: `http://localhost:${port}`, storage });
  saved.update(viewOf(end.seq + 1, end.seq + 1));
  await until(() => Boolean(writes.at(-1)?.matches.finished), 'the finished match');
  const { match, balls } = writes.at(-1)!.matches.finished!;
  expect(balls).toEqual(await store.getBalls(second - 1, end.seq - second + 1));
  expect(match).toMatchObject({ matchStartSeq: second, lastResult: end.result, team2: end.battingTeam, status: 'completed' });
  expect((await store.getMatch()).lastResult).toBe(match.lastResult);
}, 30_000);

it('goes on without storage, and never says that something was saved', async () => {
  const broken = async () => { throw new Error('blocked'); };
  const { saved, states } = start({ storage: { read: broken, write: broken } });
  saved.update(viewOf(1, 10, true));
  await pause(150);
  saved.update(viewOf(11, 12));
  await pause(250);
  expect(states.every(({ current }) => current === null)).toBe(true);
  // The one that has just ended is still in memory.
  expect(seqs(states.at(-1), 'finished')).toEqual([1, 10]);
});

it('says when it was saved, with the date only on another day', () => {
  const at = new Date(2026, 11, 26, 14, 32).getTime();
  expect(savedText(at, new Date(2026, 11, 26, 23, 59))).toBe('14:32');
  expect(savedText(at, new Date(2026, 11, 27, 0, 1))).toBe('14:32 on 26 Dec');
});
