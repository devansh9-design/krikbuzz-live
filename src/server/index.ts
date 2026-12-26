import { fileURLToPath } from 'node:url';
import { aiSettings, authSettings, ballInterval, commentarySettings, databaseSettings } from './config.js';
import { createPool, openAll } from './db.js';
import { startServer } from './server.js';
import { reportStartupError } from './startup.js';
import { timingLine } from './timing.js';

/** If the database hangs, stop anyway. A ball that wasn't saved is bowled again identically. */
const STOP_WITHIN_MS = 10_000;

try {
  const intervalMs = ballInterval();
  const auth = authSettings();
  const gemini = aiSettings();
  const commentary = commentarySettings(gemini !== null);
  const { url, ssl } = databaseSettings();
  const pool = createPool(url, { ssl });
  await openAll(pool);
  // Render sets RENDER, and needs every address. Elsewhere, only this computer can connect.
  const onRender = Boolean(process.env.RENDER);
  const host = onRender ? '0.0.0.0' : 'localhost';
  const server = await startServer({
    pool,
    auth,
    gemini,
    commentary,
    onRender,
    host,
    port: Number(process.env.PORT ?? 3000),
    intervalMs,
    onTiming: process.env.LOG_BALL_TIMING === '1' ? (timing) => console.log(timingLine(timing)) : undefined,
    webRoot: fileURLToPath(new URL('../web', import.meta.url)),
  });
  console.log(`Krikbuzz Live is running at http://${host}:${server.port}`);
  console.log(gemini
    ? `Chat is checked and commentary is written by ${gemini.model}, up to ${commentary.maxBatch} balls in a request.`
    : 'No GEMINI_API_KEY: chat is checked by the local rules only, commentary has only automatic lines, and Ask uses keywords.');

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
