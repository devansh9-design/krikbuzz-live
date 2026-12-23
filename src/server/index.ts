import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { buildApp } from './app.js';

const port = Number(process.env.PORT ?? 3000);

const app = buildApp({
  seed: randomBytes(32).toString('hex'),
  webRoot: fileURLToPath(new URL('../web', import.meta.url)),
});

try {
  // Local only for now. Deployment will need host 0.0.0.0.
  await app.listen({ port, host: 'localhost' });
  console.log(`Krikbuzz Live is running at http://localhost:${port}`);
} catch (error) {
  console.error(`Could not start on port ${port}:`, error instanceof Error ? error.message : error);
  process.exit(1);
}
