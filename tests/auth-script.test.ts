// Proves that the live check passes on a good server, and never prints the admin login.

import { spawn } from 'node:child_process';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { RunningServer } from '../src/server/server.js';
import { newTestPool, startTestServer, TEST_AUTH, wipe } from './helpers.js';

const pool = newTestPool();
let server: RunningServer;
beforeAll(async () => {
  await wipe(pool);
  server = await startTestServer({ pool, port: 0, intervalMs: 1000 });
});
afterAll(async () => {
  await server.stop();
  await pool.end();
});

const run = (password: string, ...options: string[]) =>
  new Promise<{ code: number | null; output: string }>((resolve) => {
    const env = { ...process.env, ADMIN_EMAIL: TEST_AUTH.adminEmail, ADMIN_PASSWORD: password };
    const args = ['scripts/test-auth.mjs', `http://localhost:${server.port}`, ...options];
    const child = spawn(process.execPath, args, { env });
    let output = '';
    child.stdout.on('data', (text) => (output += text));
    child.stderr.on('data', (text) => (output += text));
    child.on('close', (code) => resolve({ code, output }));
  });

it('passes on the real server', async () => {
  const { code, output } = await run(TEST_AUTH.adminPassword);
  expect(output).toContain('PASS');
  expect(output).not.toContain('FAILED');
  expect(code).toBe(0);
  for (const secret of [TEST_AUTH.adminEmail, TEST_AUTH.adminPassword, 'eyJ']) expect(output).not.toContain(secret);
}, 30_000);

it('fails when the admin login is wrong, without printing it', async () => {
  const { code, output } = await run('some wrong password');
  expect(output).toContain('FAILED the admin can log in (got 401 invalid_credentials)');
  expect(output).not.toContain('some wrong password');
  expect(output).not.toContain(TEST_AUTH.adminEmail);
  expect(code).toBe(1);
}, 30_000);

it('passes with forged addresses', async () => {
  const { code, output } = await run('unused', '--forged');
  expect(output).toContain('PASS');
  expect(code).toBe(0);
}, 30_000);
