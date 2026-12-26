// Proves that the live check of chat passes on a good server, and notices leaked abuse.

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
    const child = spawn(process.execPath, ['scripts/test-chat.mjs', `http://localhost:${server.port}`]);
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

it('fails when a blocked message is shown', async () => {
  await pool.query(`
    CREATE OR REPLACE FUNCTION ${SCHEMA}.show_blocked() RETURNS trigger LANGUAGE plpgsql AS
      $$ BEGIN NEW.status := 'visible'; RETURN NEW; END $$;
    CREATE TRIGGER show_blocked BEFORE INSERT ON chat_messages
      FOR EACH ROW EXECUTE FUNCTION ${SCHEMA}.show_blocked()`);
  const { code, output } = await run();
  expect(output).toMatch(/FAILED the blocked message is not in the history/);
  expect(code).toBe(1);
}, 45_000);
