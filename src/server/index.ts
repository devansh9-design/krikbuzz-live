import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';
import { databaseUrl } from './config.js';
import { createPool } from './db.js';
import { reportStartupError } from './startup.js';
import { openStore } from './store.js';

const port = Number(process.env.PORT ?? 3000);

try {
  const pool = createPool(databaseUrl());
  const app = buildApp({
    store: await openStore(pool),
    webRoot: fileURLToPath(new URL('../web', import.meta.url)),
  });
  // Local only for now. Deployment will need host 0.0.0.0.
  await app.listen({ port, host: 'localhost' });
  console.log(`Krikbuzz Live is running at http://localhost:${port}`);
} catch (error) {
  reportStartupError(error);
  process.exit(1);
}
