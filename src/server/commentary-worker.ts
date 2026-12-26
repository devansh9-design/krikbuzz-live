// Gives every ball a line from Gemini, some time after it was bowled. Runs beside the match and
// shares nothing with it but the database, so it can't hold up a ball. Rules: SPEC 3.11.
//
// Two loops: one for matches that someone is watching, one for everything that is waiting. They
// may run at once, and so may another server's, because each ball is reserved before it is sent.

import type { CommentaryEvent, MatchId } from '../shared/types.js';
import { quotaDay } from './ai-quota.js';
import type { Ai } from './ai.js';
import { askForLines } from './commentary.js';
import { lineKey } from './commentary-check.js';
import { fallbackLine } from './commentary-fallback.js';
import {
  MAX_REJECTIONS, type BallKey, type CommentaryStore, type Line, type UsagePart, type WaitingBall,
} from './commentary-store.js';
import { sleep } from './wait.js';

export interface CommentarySettings {
  /** Most balls in one request. */
  maxBatch: number;
  timeoutMs: number;
  /** Between requests while someone is watching. */
  watchedGapMs: number;
  /** Between requests for everything that is waiting. */
  idleGapMs: number;
}

export type UsageLimits = Record<UsagePart, number>;

const COMMENTARY_SHARE = 0.5;
const RETRY_SHARE = 0.2;
const DAY_MS = 24 * 60 * 60 * 1000;

/** How commentary's part of the day is divided (SPEC 3.11, "Sharing the free quota"). */
export function usageLimits(rpd: number, idleGapMs: number): UsageLimits {
  const all = Math.floor(rpd * COMMENTARY_SHARE);
  const retry = Math.floor(all * RETRY_SHARE);
  const scheduled = Math.min(all - retry, Math.ceil(DAY_MS / idleGapMs));
  return { retry, scheduled, watched: all - retry - scheduled };
}

export interface WorkerTimes {
  /** A watched ball without a line gets a fallback after this long. */
  fallbackAfterMs: number;
  fallbackCheckMs: number;
  /** Between requests caused by someone starting to watch. */
  joinGapMs: number;
  /** Someone who comes back within this time was never away. */
  awayAfterMs: number;
  /** After the first failure. It doubles each time, up to the longest. */
  firstPauseMs: number;
  longestPauseMs: number;
  /** When this minute has no room for another request. */
  fullMinuteMs: number;
}

const TIMES: WorkerTimes = {
  fallbackAfterMs: 45_000,
  fallbackCheckMs: 5_000,
  joinGapMs: 60_000,
  awayAfterMs: 60_000,
  firstPauseMs: 15_000,
  longestPauseMs: 30 * 60_000,
  fullMinuteMs: 10_000,
};

/** A reservation outlasts its request by this much. */
const RESERVE_EXTRA_MS = 30_000;
/** Balls that can get a fallback in one go. The next check takes the rest. */
const FALLBACK_BATCH = 300;
/** Matches whose lines are kept in memory. One batch can have balls of about 5. */
const KEPT_MATCHES = 20;
/** A line rejected this often is replaced by a fallback while later attempts go on. */
const FALLBACK_AFTER_REJECTIONS = 2;

export interface WorkerOptions {
  store: CommentaryStore;
  /** Null without a key: then only fallbacks are written. */
  gemini: { ai: Ai; limits: UsageLimits } | null;
  settings: CommentarySettings;
  /** Called with lines that are already saved. */
  publish(matchId: MatchId, lines: CommentaryEvent[]): void;
  onError(error: unknown, message: string): void;
  /** Called for each ball that keeps its fallback, because Gemini's line was rejected 5 times. */
  onGivenUp?(ball: BallKey, reason: string): void;
  times?: Partial<WorkerTimes>;
}

export interface Worker {
  /** Call it whenever the number of open connections to a match centre changes. */
  watching(matchId: MatchId, connections: number): void;
  /** Gives up any request at once, and gives its balls back. */
  stop(): Promise<void>;
}

/** What came of one try to send a request. "full": there may be more balls waiting. */
type Outcome = 'nothing' | 'done' | 'full' | 'failed' | 'minute_full' | 'spent';

export function startCommentaryWorker(options: WorkerOptions): Worker {
  const { store, gemini, settings, publish, onError, onGivenUp } = options;
  const times = { ...TIMES, ...options.times };
  const { maxBatch, timeoutMs, watchedGapMs, idleGapMs } = settings;
  const stopping = new AbortController();
  const { signal } = stopping;

  // ---- Who is watching

  interface Audience {
    connections: number;
    since: number;
    leftAt: number;
  }
  const audiences = new Map<MatchId, Audience>();
  const watched = () => [...audiences].filter(([, { connections }]) => connections > 0).map(([id]) => id);
  let hasJoined = false;
  let lastJoinAt = -Infinity;

  // ---- Health. Shared by both loops: if Gemini fails for one, the other must wait too.

  let failures = 0;
  let pauseUntil = 0;
  /** Halved after a batch that Gemini couldn't finish, and doubled after each good one. */
  let batchLimit = maxBatch;
  /** When to try again with the retry part, or null if nothing has failed or been left over. */
  let retryAt: number | null = null;
  /** The day on which each part ran out. */
  const spentOn: Partial<Record<UsagePart, string>> = {};

  const today = () => quotaDay(Date.now());
  const canPay = (parts: readonly UsagePart[]) => parts.some((part) => spentOn[part] !== today());

  async function pay(parts: readonly UsagePart[]): Promise<boolean> {
    const day = today();
    for (const part of parts) {
      if (spentOn[part] === day) continue;
      if (await store.countRequest(day, part, gemini!.limits[part])) return true;
      spentOn[part] = day;
    }
    return false;
  }

  /** `isGeminiWorking`: it answered, so there is no outage to wait for. */
  function failed(size: number, shouldHalve: boolean, isGeminiWorking: boolean): Outcome {
    if (shouldHalve) batchLimit = Math.max(1, Math.ceil(size / 2));
    if (!isGeminiWorking) failures++;
    const pause = Math.min(times.longestPauseMs, times.firstPauseMs * 2 ** Math.max(0, failures - 1));
    pauseUntil = Date.now() + pause;
    retryAt = pauseUntil;
    wakeWaiting();
    return 'failed';
  }

  // ---- Lines already used. One may not be repeated within a match, but in another match it is a
  // different fact. Kept between requests, because both loops can be waiting for Gemini at once.

  const used = new Map<string, Set<string>>();
  function usedIn({ matchId, cycleNo }: { matchId: MatchId; cycleNo: number }): Set<string> {
    const key = `${matchId} ${cycleNo}`;
    const lines = used.get(key) ?? new Set<string>();
    // Moved to the end, so that the match used longest ago is forgotten first.
    used.delete(key);
    used.set(key, lines);
    if (used.size > KEPT_MATCHES) used.delete(used.keys().next().value!);
    return lines;
  }

  // ---- One request

  /** Reserves balls, asks for their lines, and saves them. It never throws. */
  async function run(parts: readonly UsagePart[], only?: readonly MatchId[]): Promise<Outcome> {
    if (!canPay(parts)) return 'spent';
    let reserved: BallKey[] = [];
    try {
      const limit = Math.min(batchLimit, maxBatch);
      reserved = await store.reserve(limit, timeoutMs + RESERVE_EXTRA_MS, only);
      if (reserved.length === 0) return 'nothing';
      const { balls, lines } = await store.read(reserved);
      for (const each of lines) usedIn(each).add(lineKey(each.line));

      let payError: unknown = null;
      const { lines: checked, reply } = await askForLines(gemini!.ai, balls.map(({ facts }) => facts), timeoutMs, {
        usedFor: (index) => usedIn(balls[index]!),
        signal,
        confirm: async () => {
          try {
            return await pay(parts);
          } catch (error) {
            payError = error;
            return false;
          }
        },
      });
      if (payError) throw payError;

      const isList = reply.outcome === 'answered' && Array.isArray(reply.answer);
      if (isList) {
        failures = 0;
        batchLimit = Math.min(maxBatch, batchLimit * 2);
        const accepted: Line[] = [];
        const rejected: { ball: WaitingBall; reason: string }[] = [];
        checked.results.forEach((result, index) => {
          const ball = balls[index]!;
          if (result.outcome === 'accepted') accepted.push({ matchId: ball.matchId, seq: ball.seq, line: result.line });
          else rejected.push({ ball, reason: result.outcome === 'rejected' ? result.rejection.reason : 'missing' });
        });
        try {
          tell(await store.saveAi(accepted), 'ai');
        } catch (error) {
          // Not saved, so the next answer may use the same lines.
          checked.results.forEach((result, index) => {
            if (result.outcome === 'accepted') usedIn(balls[index]!).delete(lineKey(result.line));
          });
          throw error;
        }
        await reject(rejected);
        return reserved.length >= limit ? 'full' : 'done';
      }

      const reason = reply.outcome === 'failed' ? reply.reason : 'unreadable';
      if (reply.outcome === 'refused' && balls.length === 1) {
        // Nothing smaller to try, so it is this ball that Gemini won't write about.
        await reject([{ ball: balls[0]!, reason: 'refused' }]);
        return 'done';
      }
      await store.release(reserved);
      switch (reason) {
        case 'stopped':
          return 'nothing';
        case 'minute_limit':
          return 'minute_full';
        case 'day_limit':
          // Unless our own count said so, it was Google, and that is for every part.
          if (canPay(parts)) for (const part of ['retry', 'scheduled', 'watched'] as const) spentOn[part] = today();
          return 'spent';
        case 'timeout':
          return failed(balls.length, true, false);
        case 'unreadable':
          return failed(balls.length, true, true);
        default:
          return failed(balls.length, false, false);
      }
    } catch (error) {
      onError(error, 'Commentary failed; trying again later');
      // If this fails too, the reservation simply ends.
      await store.release(reserved).catch(() => undefined);
      return failed(reserved.length, false, false);
    }
  }

  function tell(lines: readonly Line[], commentarySource: CommentaryEvent['commentarySource']): void {
    const byMatch = new Map<MatchId, CommentaryEvent[]>();
    for (const { matchId, seq, line } of lines) {
      if (!byMatch.has(matchId)) byMatch.set(matchId, []);
      byMatch.get(matchId)!.push({ type: 'commentary', seq, commentary: line, commentarySource });
    }
    for (const [matchId, events] of byMatch) publish(matchId, events.sort((a, b) => a.seq - b.seq));
  }

  async function reject(rejected: readonly { ball: WaitingBall; reason: string }[]): Promise<void> {
    const byKey = new Map(rejected.map((each) => [`${each.ball.matchId} ${each.ball.seq}`, each]));
    const needFallback: WaitingBall[] = [];
    for (const { matchId, seq, rejections, hasLine } of await store.reject(rejected.map(({ ball }) => ball))) {
      const { ball, reason } = byKey.get(`${matchId} ${seq}`)!;
      if (rejections >= MAX_REJECTIONS) onGivenUp?.({ matchId, seq }, reason);
      if (rejections >= FALLBACK_AFTER_REJECTIONS && !hasLine) needFallback.push(ball);
    }
    await writeFallbacks(needFallback);
  }

  async function writeFallbacks(balls: readonly WaitingBall[]): Promise<void> {
    const lines = balls.map(({ matchId, seq, facts }) => ({ matchId, seq, line: fallbackLine(facts, seq) }));
    tell(await store.saveFallback(lines), 'fallback');
  }

  // ---- The loops

  /** Replaced each time it is used. It ends the loops' waits early. */
  let waiting = new AbortController();
  function wakeWaiting(): void {
    const old = waiting;
    waiting = new AbortController();
    old.abort();
  }
  const waitUntil = (time: number) =>
    sleep(Math.max(0, time - Date.now()), AbortSignal.any([signal, waiting.signal]));

  async function watchedLoop(): Promise<void> {
    let next = Date.now() + watchedGapMs;
    while (!signal.aborted) {
      if (!hasJoined) await waitUntil(next);
      if (signal.aborted) return;
      const isJoin = hasJoined;
      if (!isJoin && Date.now() < next) continue;
      hasJoined = false;
      const matches = watched();
      if (matches.length > 0 && Date.now() >= pauseUntil) {
        const startedAt = Date.now();
        const outcome = await run(['watched'], matches);
        if (isJoin && outcome !== 'nothing') lastJoinAt = startedAt;
        next = startedAt;
      }
      // From the start of the last request, so a slow one doesn't make the next one later.
      next = Math.max(next + watchedGapMs, Date.now());
    }
  }

  async function everythingLoop(): Promise<void> {
    let next = Date.now() + idleGapMs;
    try {
      // After a long sleep, older balls have waited long enough already.
      if (await store.hasWaitedSince(new Date(Date.now() - idleGapMs))) next = Date.now();
    } catch (error) {
      onError(error, 'Could not read the commentary queue');
    }
    while (!signal.aborted) {
      const due = Math.max(pauseUntil, Math.min(next, retryAt ?? Infinity));
      if (Date.now() < due) {
        await waitUntil(due);
        continue;
      }
      const isScheduled = Date.now() >= next;
      retryAt = null;
      if (isScheduled) next = Date.now() + idleGapMs;
      // One scheduled request a run. Whatever is left over belongs to the retry part.
      const outcome = await run(isScheduled ? ['scheduled', 'retry'] : ['retry']);
      if (outcome === 'full') retryAt = Date.now();
      if (outcome === 'minute_full') {
        if (isScheduled) next = Date.now() + times.fullMinuteMs;
        else retryAt = Date.now() + times.fullMinuteMs;
      }
    }
  }

  async function fallbackLoop(): Promise<void> {
    while (!signal.aborted) {
      await sleep(times.fallbackCheckMs, signal);
      for (const matchId of watched()) {
        const bowledBy = Date.now() - times.fallbackAfterMs;
        // Someone who has just arrived gives Gemini the same time for the older balls.
        if (signal.aborted || audiences.get(matchId)!.since > bowledBy) continue;
        try {
          const keys = await store.withoutLine(matchId, new Date(bowledBy), FALLBACK_BATCH);
          if (keys.length > 0) await writeFallbacks((await store.read(keys)).balls);
        } catch (error) {
          onError(error, 'Could not save fallback commentary; trying again');
        }
      }
    }
  }

  const loops = Promise.all([fallbackLoop(), ...(gemini ? [watchedLoop(), everythingLoop()] : [])]);

  return {
    watching(matchId, connections) {
      const now = Date.now();
      const audience = audiences.get(matchId) ?? { connections: 0, since: now, leftAt: -Infinity };
      audiences.set(matchId, audience);
      const isFirst = audience.connections === 0 && connections > 0;
      if (audience.connections > 0 && connections === 0) audience.leftAt = now;
      audience.connections = connections;
      if (!isFirst || now - audience.leftAt < times.awayAfterMs) return;
      audience.since = now;
      if (now - lastJoinAt < times.joinGapMs) return;
      hasJoined = true;
      wakeWaiting();
    },
    async stop() {
      stopping.abort();
      await loops;
    },
  };
}
