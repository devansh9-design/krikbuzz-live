import { fileURLToPath } from 'node:url';
import { ballInterval, databaseUrl } from './config.js';
import { createPool } from './db.js';
import { startServer } from './server.js';
import { reportStartupError } from './startup.js';

/** If the database hangs, stop anyway. A ball that wasn't saved is bowled again identically. */
const STOP_WITHIN_MS = 10_000;

try {
  const intervalMs = ballInterval();
  const pool = createPool(databaseUrl());
  const server = await startServer({
    pool,
    port: Number(process.env.PORT ?? 3000),
    intervalMs,
    webRoot: fileURLToPath(new URL('../web', import.meta.url)),
  });
  console.log(`Krikbuzz Live is running at http://localhost:${server.port}`);

  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    console.log('Stopping…');
    setTimeout(() => process.exit(1), STOP_WITHIN_MS).unref();
    await server.stop();
    await pool.end();
    process.exit(0);
  };
  // SIGBREAK is Ctrl+Break on Windows.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK'] as const) process.on(signal, stop);
} catch (error) {
  reportStartupError(error);
  process.exit(1);
}
