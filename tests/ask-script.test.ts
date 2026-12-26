// Proves that the live check of "Ask the match" passes on a good server, and notices a wrong number.

import { spawn } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { text } from 'node:stream/consumers';
import { afterAll, afterEach, beforeEach, expect, it } from 'vitest';
import type { RunningServer } from '../src/server/server.js';
import { openStore } from '../src/server/store.js';
import { bowlNext, newTestPool, startTestServer, wipe } from './helpers.js';

const pool = newTestPool();
let server: RunningServer;
beforeEach(async () => {
  await wipe(pool);
  const store = await openStore(pool);
  for (let n = 0; n < 40; n++) await bowlNext(store);
  server = await startTestServer({ pool, port: 0, intervalMs: 150 });
});
afterEach(() => server.stop());
afterAll(() => pool.end());

const run = (port: number) =>
  new Promise<{ code: number | null; output: string }>((resolve) => {
    const child = spawn(process.execPath, ['scripts/test-ask.mjs', `http://localhost:${port}`]);
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk));
    child.stderr.on('data', (chunk) => (output += chunk));
    child.on('close', (code) => resolve({ code, output }));
  });

it('passes on the real server, without printing a token', async () => {
  const { code, output } = await run(server.port);
  expect(output).toContain('PASS');
  expect(output).not.toContain('FAILED');
  expect(output).not.toContain('eyJ');
  expect(code).toBe(0);
}, 30_000);

it('fails when an answer has a wrong score', async () => {
  // Passes everything on, but adds a run to each score.
  const proxy = http.createServer(async (request, response) => {
    const body = await text(request);
    const { authorization } = request.headers;
    const reply = await fetch(`http://localhost:${server.port}${request.url}`, {
      method: request.method, body: body || undefined, headers: { 'Content-Type': 'application/json', ...(authorization && { authorization }) },
    });
    const wrong = (await reply.text()).replace(/ are (\d+)\//, (_all, score) => ` are ${Number(score) + 1}/`);
    response.writeHead(reply.status, { 'Content-Type': 'application/json' }).end(wrong);
  });
  await new Promise<void>((resolve) => proxy.listen(0, 'localhost', resolve));
  try {
    const { code, output } = await run((proxy.address() as AddressInfo).port);
    expect(output).toMatch(/FAILED it matches the balls \(missing/);
    expect(output).toContain('FAIL: 1 failed.');
    expect(code).toBe(1);
  } finally {
    proxy.closeAllConnections();
    proxy.close();
  }
}, 30_000);
