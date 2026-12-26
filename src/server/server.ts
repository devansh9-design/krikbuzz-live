import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import type { MatchId } from '../shared/types.js';
import { openAccounts } from './accounts.js';
import { createAiQuota, type AiLimits } from './ai-quota.js';
import { createAi, NO_AI, type GeminiSettings } from './ai.js';
import { openAsk } from './ask.js';
import { buildApp, type AppOptions } from './app.js';
import { countAiMessagesToday, openChat } from './chat.js';
import { openCommentaryStore } from './commentary-store.js';
import {
  startCommentaryWorker, usageLimits, type CommentarySettings, type Worker, type WorkerTimes,
} from './commentary-worker.js';
import type { AuthSettings } from './config.js';
import { createHub } from './hub.js';
import type { BlockOptions } from './blocks.js';
import { openCatchUps } from './catch-up.js';
import { openHistories } from './history.js';
import { createLimit } from './limit.js';
import { openPredictions } from './predictions.js';
import { openStores } from './store.js';
import { startTimer, type Timer, type TimerOptions } from './timer.js';

export interface ServerOptions
  extends Pick<AppOptions, 'webRoot' | 'logStream' | 'onRender'>,
    Pick<TimerOptions, 'onTiming' | 'idleCheckMs'> {
  pool: pg.Pool;
  auth: AuthSettings;
  /** Without it, local rules alone check the chat, and keywords alone answer questions. Tests set baseUrl to their own server. */
  gemini?: (GeminiSettings & AiLimits & { baseUrl?: string }) | null;
  /** Without it, no ball gets a line. Tests may shorten its waits. */
  commentary?: CommentarySettings & { times?: Partial<WorkerTimes> };
  port: number;
  /** Default: this computer only. */
  host?: string;
  intervalMs: number;
  /** Tests may keep the blocks of stored balls sooner. */
  history?: BlockOptions;
}

export interface RunningServer {
  port: number;
  stop(): Promise<void>;
}

const DAY_MS = 24 * 60 * 60 * 1000;

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const { pool, auth, gemini, commentary, port, host = 'localhost', intervalMs, idleCheckMs, onTiming, history, ...appOptions } = options;
  const stores = await openStores(pool);
  // One limit for everything but the timers, so that the next ball never waits for a connection.
  const limit = createLimit();
  const histories = openHistories(stores, limit, history);
  const catchUps = openCatchUps(stores, limit, history);
  const accounts = await openAccounts(pool, auth.jwtSecret, limit);
  const predictions = openPredictions(pool, limit);
  const timers: Partial<Record<MatchId, Timer>> = {};
  const ai = gemini
    ? createAi({
        settings: gemini,
        quota: createAiQuota(gemini, { chat: await countAiMessagesToday(pool) }),
        baseUrl: gemini.baseUrl,
        onFailure: (reason, status) => app.log.warn({ reason, status }, 'Gemini gave no answer'),
      })
    : NO_AI;
  const app = buildApp({
    stores,
    accounts,
    predictions,
    chat: openChat(pool, limit, ai),
    ask: openAsk({ pool, limit, ai, rpd: gemini?.rpd ?? 0, onError: (error, message) => app.log.error({ err: error }, message) }),
    limit,
    histories,
    onStarted: (id) => timers[id]?.wake(),
    onChat: (message) => hub.publishChat(message),
    ...appOptions,
  });
  if (!(await accounts.ensureAdmin(auth.adminEmail, auth.adminPassword))) {
    app.log.error('ADMIN_EMAIL belongs to a fan account, so there is no admin with that email. Nothing was changed.');
  }
  const onError = (error: unknown, message: string) => app.log.error({ err: error }, message);
  let worker: Worker | undefined;
  const connections = new Map<MatchId, number>();
  const hub = createHub({
    stores, onError, limit, catchUps,
    onWatching(id, count) {
      connections.set(id, count);
      worker?.watching(id, count);
    },
  });
  app.server.on('upgrade', hub.upgrade);
  await app.listen({ port, host });
  // Only once the port is free, so a second copy started by mistake doesn't bowl.
  // One timer each, so nothing that happens to sandbox can hold up demo.
  for (const id of ['demo', 'sandbox'] as const) {
    timers[id] = startTimer({
      store: stores[id],
      intervalMs,
      idleCheckMs,
      publish: (ball) => hub.publish(id, ball),
      publishOver(result, lastSeq) {
        predictions.pointsChanged(id);
        hub.publishOver(id, result, lastSeq);
      },
      onError,
      onTiming: id === 'demo' ? onTiming : undefined,
    });
  }

  if (commentary) {
    const limits = gemini ? usageLimits(gemini.rpd, commentary.idleGapMs) : null;
    if (limits && limits.scheduled * commentary.maxBatch < DAY_MS / intervalMs) {
      app.log.warn('GEMINI_RPD and COMMENTARY_MAX_BATCH are too small for a line on every ball, so the queue will grow.');
    }
    worker = startCommentaryWorker({
      store: openCommentaryStore(pool, limit, (keys, isCertain) => {
        for (const { matchId, seq } of keys) {
          histories[matchId].changed([seq], isCertain);
          catchUps[matchId].changed([seq], isCertain);
        }
      }),
      gemini: limits && { ai, limits },
      settings: commentary,
      times: commentary.times,
      publish: (id, lines) => void hub.publishCommentary(id, lines),
      onError,
      onGivenUp: (ball, reason) => app.log.warn({ ...ball, reason }, 'A ball keeps its fallback line: Gemini was rejected 5 times'),
    });
    // Anyone who connected before it started.
    for (const [id, count] of connections) worker.watching(id, count);
  }

  return {
    port: (app.server.address() as AddressInfo).port,
    async stop() {
      await Promise.all([timers.demo?.stop(), timers.sandbox?.stop(), worker?.stop()]);
      await hub.close();
      await app.close();
    },
  };
}
