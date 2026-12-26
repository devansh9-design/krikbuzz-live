// Measures 50 clients that ask for the whole history over the WebSocket at once (since=0), while
// 50 others follow the match live. On this computer only. Run "npm run build" first.
//   npm run test:catch-up            1 day: 34,560 balls
//   npm run test:catch-up -- 241920  7 days, a few minutes
// It fills a schema of its own in the test database and removes it afterwards. The server and the
// clients run in separate processes, so the server's memory never includes the clients.

import { fork } from 'node:child_process';
import pg from 'pg';
import WebSocket from 'ws';
import { testDatabaseUrl } from '../dist/server/config.js';
import { createPool } from '../dist/server/db.js';
import { fill, HEAP_MB, INTERVAL_MS, MAX_MEMORY_MB, options, SCHEMA, serve } from './history-server.mjs';

const CLIENTS = 50;
const PROCESSES = 5;
const FOLLOWERS = 50;
const MAX_LATE_MS = 1000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Clients that want everything. They check each seq without parsing the rest of the ball. */
async function download(port, count) {
  const seqOf = /^\{"type":"ball","seq":(\d+),/;
  await Promise.all(Array.from({ length: CLIENTS / PROCESSES }, () => new Promise((resolve) => {
    const started = Date.now();
    const socket = new WebSocket(`ws://localhost:${port}/ws?matchId=demo&since=0`, { perMessageDeflate: false });
    let last = 0;
    let bytes = 0;
    let problem = null;
    let live = 0;
    const finish = () => {
      process.send({ last, bytes, problem, live, ms: doneAt - started });
      socket.terminate();
      resolve();
    };
    let doneAt = 0;
    socket.on('message', (data) => {
      const found = seqOf.exec(data.toString('latin1', 0, 60));
      if (!found) return;
      bytes += data.length;
      if (Number(found[1]) !== last + 1) problem ??= `${found[1]} came after ${last}`;
      last = Number(found[1]);
      if (last === count) doneAt = Date.now();
      // Then a few live balls, to see that it really went live.
      if (last > count && Date.now() - Date.parse(JSON.parse(data).emittedAt) < 1000 && ++live === 3) finish();
    });
    socket.on('close', (code) => {
      if (live < 3) { problem ??= `closed with ${code}`; doneAt ||= Date.now(); finish(); }
    });
  })));
  process.exit(0);
}

async function measure(count) {
  const failures = [];
  const check = (what, passed) => {
    console.log(`${passed ? 'ok  ' : 'FAIL'} ${what}`);
    if (!passed) failures.push(what);
  };
  const admin = new pg.Pool({ connectionString: testDatabaseUrl() });
  const pool = createPool(testDatabaseUrl(), {
    options: `${options.options} -c synchronous_commit=off`, query_timeout: 120_000, connectionTimeoutMillis: 120_000,
  });
  const children = [];
  const sockets = [];
  let server;
  try {
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`);
    await fill(pool, count);
    await pool.query('ANALYZE');
    console.log(`${count.toLocaleString('en')} stored balls. Node's heap limit: ${HEAP_MB} MB.`);

    server = fork(new URL(import.meta.url), ['serve'], { execArgv: ['--expose-gc', `--max-old-space-size=${HEAP_MB}`] });
    const ask = (message) => new Promise((resolve, reject) => {
      const stopped = () => reject(new Error('The server has stopped'));
      server.once('exit', stopped);
      server.once('message', (reply) => {
        server.off('exit', stopped);
        resolve(reply);
      });
      if (message) server.send(message);
    });
    const { port } = await ask();
    const received = [];
    for (let n = 0; n < FOLLOWERS; n++) {
      const seqs = [];
      const socket = new WebSocket(`ws://localhost:${port}/ws?matchId=demo`);
      sockets.push({ socket, seqs });
      socket.on('message', (data) => {
        const ball = JSON.parse(String(data));
        if (ball.type !== 'ball') return;
        seqs.push(ball.seq);
        received.push(Date.now() - Date.parse(ball.emittedAt));
      });
      await new Promise((resolve) => socket.once('open', resolve));
    }
    await sleep(3000);
    const rest = await ask('memory');
    console.log(`     before: ${Math.max(...received)} ms for the slowest live ball, memory peak ${rest.max.toFixed(0)} MB`);

    received.length = 0;
    const results = [];
    const started = Date.now();
    await Promise.all(Array.from({ length: PROCESSES }, () => new Promise((resolve) => {
      const child = fork(new URL(import.meta.url), ['download', String(port), String(count)]);
      children.push(child);
      child.on('message', (result) => results.push(result));
      child.once('exit', resolve);
    })));
    const seconds = (Date.now() - started) / 1000;
    const { max, cpu } = await ask('memory');
    const slowest = received.reduce((most, each) => Math.max(most, each), 0);
    const sent = results.reduce((sum, { bytes }) => sum + bytes, 0);
    const times = results.map(({ ms }) => ms / 1000).sort((a, b) => a - b);
    console.log(`     ${results.length} clients got the history in ${times[0]?.toFixed(1)} to ${times.at(-1)?.toFixed(1)} s, ${(sent / 1e9).toFixed(2)} GB in all`);
    console.log(`     server CPU ${((cpu.user + cpu.system - rest.cpu.user - rest.cpu.system) / 1e6).toFixed(1)} s, reads of the balls table: ${await readsOf(pool)}`);
    for (const { problem } of results) if (problem) console.log(`     ${problem}`);
    check('every client got every ball once and in order, then live balls', results.length === CLIENTS && results.every(({ problem, last }) => !problem && last > count));
    const expected = (seconds * 1000) / INTERVAL_MS * FOLLOWERS;
    check(`followers got live balls all the time: ${received.length} of about ${Math.round(expected)}`, received.length > expected * 0.9);
    check(`every live ball within ${MAX_LATE_MS} ms: slowest ${slowest} ms`, slowest < MAX_LATE_MS);
    check('no follower missed or repeated a ball', sockets.every(({ seqs }) => seqs.every((seq, index) => index === 0 || seq === seqs[index - 1] + 1)));
    check(`memory under ${MAX_MEMORY_MB} MB: peak ${max.toFixed(0)} MB`, max < MAX_MEMORY_MB);
  } finally {
    for (const child of children) if (child.exitCode === null) child.kill();
    for (const { socket } of sockets) socket.terminate();
    if (server?.connected) {
      const gone = new Promise((resolve) => server.once('exit', resolve));
      server.send('stop');
      await gone;
    }
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin.end();
  }
  console.log(failures.length === 0 ? 'PASS' : `FAIL: ${failures.join('; ')}`);
  process.exitCode = failures.length === 0 ? 0 : 1;
}

/** Rows that PostgreSQL fetched for each stored ball: about 1 if a block was read once, 50 if once for each client. */
async function readsOf(pool) {
  await sleep(1000);
  const { rows: [row] } = await pool.query(
    `SELECT (idx_tup_fetch::float / greatest(n_live_tup, 1))::numeric(9, 1) AS times FROM pg_stat_user_tables WHERE schemaname = $1 AND relname = 'balls'`,
    [SCHEMA],
  );
  return `about ${row.times} rows for each stored ball`;
}

const [mode, ...rest] = process.argv.slice(2);
if (mode === 'serve') await serve();
else if (mode === 'download') await download(Number(rest[0]), Number(rest[1]));
else await measure(Number(mode ?? 34_560));
