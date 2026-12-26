import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import type { MatchId } from '../shared/types.js';
import { openAccounts } from './accounts.js';
import { buildApp, type AppOptions } from './app.js';
import type { AuthSettings } from './config.js';
import { createHub } from './hub.js';
import { createLimit } from './limit.js';
import { openPredictions } from './predictions.js';
import { openStores } from './store.js';
import { startTimer, type Timer, type TimerOptions } from './timer.js';

export interface ServerOptions
  extends Pick<AppOptions, 'webRoot' | 'logStream' | 'onRender'>,
    Pick<TimerOptions, 'onTiming' | 'idleCheckMs'> {
  pool: pg.Pool;
  auth: AuthSettings;
  port: number;
  /** Default: this computer only. */
  host?: string;
  intervalMs: number;
}

export interface RunningServer {
  port: number;
  stop(): Promise<void>;
}

export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const { pool, auth, port, host = 'localhost', intervalMs, idleCheckMs, onTiming, ...appOptions } = options;
  const stores = await openStores(pool);
  // One limit for everything but the timers, so that the next ball never waits for a connection.
  const limit = createLimit();
  const accounts = await openAccounts(pool, auth.jwtSecret, limit);
  const predictions = openPredictions(pool, limit);
  const timers: Partial<Record<MatchId, Timer>> = {};
  const app = buildApp({
    stores, accounts, predictions, limit, onStarted: (id) => timers[id]?.wake(), ...appOptions,
  });
  if (!(await accounts.ensureAdmin(auth.adminEmail, auth.adminPassword))) {
    app.log.error('ADMIN_EMAIL belongs to a fan account, so there is no admin with that email. Nothing was changed.');
  }
  const onError = (error: unknown, message: string) => app.log.error({ err: error }, message);
  const hub = createHub({ stores, onError, limit });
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

  return {
    port: (app.server.address() as AddressInfo).port,
    async stop() {
      await Promise.all([timers.demo?.stop(), timers.sandbox?.stop()]);
      await hub.close();
      await app.close();
    },
  };
}
