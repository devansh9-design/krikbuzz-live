// Proves that the load test passes on a good server and notices each kind of fault.

import { spawn } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { WebSocketServer } from 'ws';
import { newTestPool, wipe, startTestServer } from './helpers.js';

const pool = newTestPool();
beforeAll(() => wipe(pool));
afterAll(() => pool.end());

const run = (port: number, clients: number, seconds: number, ...more: string[]) =>
  new Promise<{ code: number | null; output: string }>((resolve) => {
    const args = ['scripts/load-test.mjs', `http://localhost:${port}`, `${clients}`, `${seconds}`, ...more];
    const child = spawn(process.execPath, args);
    let output = '';
    child.stdout.on('data', (text) => (output += text));
    child.stderr.on('data', (text) => (output += text));
    child.on('close', (code) => resolve({ code, output }));
  });

it('passes on the real server', async () => {
  const server = await startTestServer({ pool, port: 0, intervalMs: 50 });
  try {
    const { code, output } = await run(server.port, 20, 6, '--signups', '10', '--predictions');
    expect(output).toContain('PASS');
    expect(output).toMatch(/Over results received +[1-9]/);
    expect(output).toMatch(/sent together +10: \d+ accepted, \d+ refused as too late, 0 failed\n/);
    const [, right, accepted] = /scored correctly +(\d+) of (\d+) \(innings/.exec(output)!;
    expect(Number(accepted)).toBeGreaterThan(0);
    expect(right).toBe(accepted);
    expect(output).toMatch(/Accounts created together +10 of 10/);
    expect((await pool.query(`SELECT count(*)::int AS n FROM users WHERE role = 'fan'`)).rows[0].n).toBe(10);
    expect(output).toMatch(/dropped and reconnected 10\n/);
    expect(output).toMatch(/received as catch-up +[1-9]/);
    expect(output).not.toContain('WARNING');
    expect(code).toBe(0);
  } finally {
    await server.stop();
  }
}, 30_000);

type Send = (seq: number) => void;
interface Fault {
  name: string;
  expected: string;
  /** A single client is never dropped, so the fault always happens. */
  clients?: number;
  options?: string[];
  /** How old each ball is when it is sent. */
  age?: number;
  /** Called for each client when ball `n` is due. */
  play(n: number, send: Send, client: number): void;
}
const faults: Fault[] = [
  { name: 'a missing ball', expected: '1 missing', play: (n, send) => n !== 12 && send(n) },
  {
    name: 'a repeated ball', expected: '1 repeated',
    play: (n, send) => (n === 12 ? [12, 12] : [n]).forEach(send),
  },
  {
    name: 'balls out of order', expected: '1 out of order',
    play: (n, send) => (n === 12 ? [] : n === 13 ? [13, 12] : [n]).forEach(send),
  },
  {
    name: 'late clients', expected: 'more than 1 s between the first and last client', clients: 10,
    play(n, send, client) {
      if (client % 2 === 0 || n < 12 || n > 26) send(n);
      else if (n === 26) for (let late = 12; late <= 26; late++) send(late);
    },
  },
  {
    name: 'a match that stops', expected: 'more than 3 s between balls',
    play: (n, send) => n <= 12 && send(n),
  },
  { name: 'a server that never sends a ball', expected: 'no balls to check', clients: 4, play: () => {} },
  {
    // This stand-in answers every POST with 426.
    name: 'sign-ups that fail', expected: '3 sign-ups failed (426)', options: ['--signups', '3'],
    play: (n, send) => send(n),
  },
  { name: 'a delay for everyone', expected: 'WARNING', age: 1500, play: (n, send) => send(n) },
];

it.concurrent.each(faults)('notices $name', async ({ expected, clients: count = 1, age = 0, options = [], play }) => {
  const server = new WebSocketServer({ port: 0, host: 'localhost' });
  await new Promise((resolve) => server.once('listening', resolve));
  let n = 0;
  let joined = 0;
  const clients: Send[] = [];
  server.on('connection', (socket) => {
    clients[joined++] = (seq) =>
      socket.send(JSON.stringify({ type: 'ball', seq, emittedAt: new Date(Date.now() - age).toISOString() }));
  });
  const timer = setInterval(() => {
    n++;
    clients.forEach((send, index) => play(n, send, index));
  }, 100);
  try {
    const { code, output } = await run((server.address() as AddressInfo).port, count, 5, ...options);
    expect(output).toContain(expected);
    expect(code).toBe(expected === 'WARNING' ? 0 : 1);
  } finally {
    clearInterval(timer);
    for (const client of server.clients) client.terminate();
    server.close();
  }
}, 30_000);
