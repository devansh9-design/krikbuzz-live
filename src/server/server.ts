import type { AddressInfo } from 'node:net';
import type pg from 'pg';
import { buildApp, type AppOptions } from './app.js';
import { createHub } from './hub.js';
import { openStore } from './store.js';
import { startTimer, type TimerOptions } from './timer.js';

export interface ServerOptions
  extends Pick<AppOptions, 'webRoot' | 'logStream'>, Pick<TimerOptions, 'onTiming'> {
  pool: pg.Pool;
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
  const { pool, port, host = 'localhost', intervalMs, onTiming, ...appOptions } = options;
  const store = await openStore(pool);
  const app = buildApp({ store, ...appOptions });
  const onError = (error: unknown, message: string) => app.log.error({ err: error }, message);
  const hub = createHub({ store, onError });
  app.server.on('upgrade', hub.upgrade);
  await app.listen({ port, host });
  // Only once the port is free, so a second copy started by mistake doesn't bowl.
  const timer = startTimer({ store, intervalMs, publish: hub.publish, onError, onTiming });

  return {
    port: (app.server.address() as AddressInfo).port,
    async stop() {
      await timer.stop();
      await hub.close();
      await app.close();
    },
  };
}
