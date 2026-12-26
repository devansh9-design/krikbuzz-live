// Proves that the live check of predictions passes on a good server, and notices wrong points.

import { spawn } from 'node:child_process';
import { afterAll, afterEach, beforeEach, expect, it } from 'vitest';
import type { RunningServer } from '../src/server/server.js';
import { newTestPool, SCHEMA, startTestServer, wipe } from './helpers.js';

const pool = newTestPool();
let server: RunningServer;
beforeEach(async () => {
  await wipe(pool);
  server = await startTestServer({ pool, port: 0, intervalMs: 150 });
});
afterEach(() => server.stop());
afterAll(() => pool.end());

const run = () =>
  new Promise<{ code: number | null; output: string }>((resolve) => {
    const child = spawn(process.execPath, ['scripts/test-predict.mjs', `http://localhost:${server.port}`]);
    let output = '';
    child.stdout.on('data', (text) => (output += text));
    child.stderr.on('data', (text) => (output += text));
    child.on('close', (code) => resolve({ code, output }));
  });

it('passes on the real server, without printing a token', async () => {
  const { code, output } = await run();
  expect(output).toContain('PASS');
  expect(output).not.toContain('FAILED');
  expect(output).not.toContain('eyJ');
  expect(code).toBe(0);
}, 45_000);

it('fails when an over is scored wrongly', async () => {
  await pool.query(`
    CREATE OR REPLACE FUNCTION ${SCHEMA}.wrong_points() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN NEW.points := CASE NEW.points WHEN 10 THEN 3 ELSE 10 END; RETURN NEW; END $$;
    CREATE TRIGGER wrong_points BEFORE UPDATE ON predictions
      FOR EACH ROW WHEN (NEW.status = 'scored') EXECUTE FUNCTION ${SCHEMA}.wrong_points()`);
  const { code, output } = await run();
  expect(output).toMatch(/FAILED \d+ runs in \d+ balls: \S+ earns \d+ \(got scored \d+\)/);
  expect(code).toBe(1);
}, 45_000);
