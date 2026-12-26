// Proves that the live check of commentary passes on a good server, and notices wrong lines.

import { execFileSync, spawn } from 'node:child_process';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from 'vitest';
import type { RunningServer } from '../src/server/server.js';
import { commentator, startFakeGemini, type FakeGemini } from './fake-gemini.js';
import { newTestPool, SCHEMA, startTestServer, wipe } from './helpers.js';

const pool = newTestPool();
let gemini: FakeGemini;
let server: RunningServer;
beforeAll(async () => {
  // The script uses the built checker.
  execFileSync(process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.server.json']);
  gemini = await startFakeGemini();
  gemini.respond = commentator();
}, 60_000);
beforeEach(async () => {
  await wipe(pool);
  server = await startTestServer({
    pool, port: 0, intervalMs: 150, gemini: gemini.settings(), logStream: { write: () => {} },
    commentary: { maxBatch: 500, timeoutMs: 5000, watchedGapMs: 300, idleGapMs: 60_000 },
  });
});
afterEach(() => server.stop());
afterAll(async () => {
  await gemini.stop();
  await pool.end();
});

const run = () =>
  new Promise<{ code: number | null; output: string }>((resolve) => {
    const child = spawn(process.execPath, ['scripts/test-commentary.mjs', `http://localhost:${server.port}`, '0.1']);
    let output = '';
    child.stdout.on('data', (text) => (output += text));
    child.stderr.on('data', (text) => (output += text));
    child.on('close', (code) => resolve({ code, output }));
  });

it('passes on a good server, and gives the target beside the result', async () => {
  const { code, output } = await run();
  expect(output).toContain('PASS');
  expect(output).toMatch(/Now with an AI line {9}\d+ \(100\.0%\)/);
  expect(output).toContain('within 40 s while watched.\nMet: 100.0% did.');
  expect(code).toBe(0);
}, 45_000);

it('fails on a line that is wrong for its ball', async () => {
  await pool.query(`
    CREATE OR REPLACE FUNCTION ${SCHEMA}.spoil() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN NEW.commentary := 'A magnificent 99'; RETURN NEW; END $$;
    CREATE TRIGGER spoil BEFORE UPDATE ON balls
      FOR EACH ROW WHEN (NEW.commentary IS NOT NULL) EXECUTE FUNCTION ${SCHEMA}.spoil()`);
  const { code, output } = await run();
  expect(output).toMatch(/FAIL: \d+ wrong lines; \d+ repeated lines/);
  expect(code).toBe(1);
}, 45_000);
