// Measures full downloads of the history, on this computer only. Run "npm run build" first.
//   npm run test:history                     7 days: 241,920 balls, under a minute
//   npm run test:history -- 1350000          to 31 Jan, a few minutes
//   npm run test:history -- 241920 --heap 0  without Node's memory limit
// It fills a schema of its own in the test database and removes it afterwards. The server runs in
// a process of its own, so its memory never includes this script or its 50 clients. The commentary
// is made of random words, so it shrinks less than real lines do: about 55 bytes a ball, not 30.

import { fork } from 'node:child_process';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { createGunzip } from 'node:zlib';
import pg from 'pg';
import { chromium } from 'playwright-core';
import WebSocket from 'ws';
import { testDatabaseUrl } from '../dist/server/config.js';
import { createPool } from '../dist/server/db.js';
import { newCycle, nextDelivery, startMatch } from '../dist/server/match.js';
import { startServer } from '../dist/server/server.js';
import { openStores } from '../dist/server/store.js';

const SCHEMA = 'history_test';
const INTERVAL_MS = 500;
const CLIENTS = 50;
const PATH = '/api/matches/demo/balls';
/** Render allows 512 MB. */
const MAX_MEMORY_MB = 400;
/** As in the "start" script of package.json, in MB. */
const HEAP_MB = 256;
const LARGE_BALLS = 340_000;
const MAX_LATE_MS = 1000;
const options = { options: `-c search_path=${SCHEMA}` };

async function serve() {
  const pool = createPool(testDatabaseUrl(), options);
  const server = await startServer({
    pool, port: 0, intervalMs: INTERVAL_MS, history: { keepAfterMs: 0 },
    auth: { jwtSecret: 'only-for-this-test-0123456789-abcdef', adminEmail: 'boss@example.com', adminPassword: 'only-for-this-test' },
  });
  // What the process used at the moment when it used the most.
  let peak = process.memoryUsage();
  setInterval(() => {
    const now = process.memoryUsage();
    if (now.rss > peak.rss) peak = now;
  }, 20).unref();
  process.send({ port: server.port });
  process.on('message', async (message) => {
    // maxRSS is the most memory this process has ever used, in KB.
    if (message === 'memory') {
      process.send({ max: process.resourceUsage().maxRSS / 1024, peak, cpu: process.cpuUsage() });
    } else if (message === 'collect') {
      global.gc();
      await new Promise((resolve) => setTimeout(resolve, 500));
      global.gc();
      process.send(process.memoryUsage());
    } else {
      await server.stop();
      await pool.end();
      process.exit(0);
    }
  });
}

/** Simulated matches, written straight to the tables. The last one is still in progress. */
async function fill(pool, wanted) {
  await openStores(pool);
  // Keeps this throwaway table out of the write-ahead log, which would need as much disk again.
  await pool.query('ALTER TABLE balls SET UNLOGGED');
  await pool.query(`DELETE FROM match_cycles WHERE match_id = 'demo'`);
  const start = Date.now() - wanted * 2500;
  const words = `drives cuts pulls edges finds races through covers point midwicket long on off leg stump line length short full
    crowd roars quick single hard hands soft ground rope fielder dives timing bat pad swing seam spin turn bounce pace sweetly
    neatly late early gap deep third man fine square slog sweep block leave beaten appeal down track over top again pressure`.split(/\s+/);
  const comment = () => {
    let text = 'He';
    while (text.length < 96) text += ` ${words[Math.floor(Math.random() * words.length)]}`;
    return `${text}.`;
  };
  let seq = 0;
  let rows = [];
  // Written side by side, while the next matches are simulated.
  const saves = [];
  const save = () => {
    saves.push(pool.query(
      `INSERT INTO balls (match_id, seq, cycle_no, innings, over_no, ball_no, striker, non_striker, bowler, batter_runs, extras, runs,
         extras_type, legal_ball, free_hit, wicket_kind, player_out, fielder, emitted_at, commentary, commentary_source)
       SELECT 'demo', r.*, 'ai' FROM jsonb_to_recordset($1::jsonb) AS r (a bigint, b int, c smallint, d smallint, e smallint, f text, g text,
         h text, i smallint, j smallint, k smallint, l text, m boolean, n boolean, o text, p text, q text, r timestamptz, s text)`,
      [JSON.stringify(rows)],
    ));
    rows = [];
  };
  for (let cycleNo = 1; seq < wanted; cycleNo++) {
    const seed = String(cycleNo * 7919);
    const cycle = newCycle(seed, cycleNo, seq + 1, 'standard');
    const at = (each) => new Date(start + each * 2500);
    await pool.query(
      `INSERT INTO match_cycles (match_id, cycle_no, seed, scenario, team1, team2, venue, toss_winner, toss_decision, first_seq, started_at)
       VALUES ('demo', $1, $2, 'standard', $3, $4, $5, $6, $7, $8, $9)`,
      [cycleNo, seed, cycle.team1, cycle.team2, cycle.venue, cycle.tossWinner, cycle.tossDecision, seq + 1, at(seq)],
    );
    let state = startMatch(cycle);
    let result = null;
    while (result === null && seq < wanted) {
      const next = nextDelivery(state, ++seq);
      const { ball } = next;
      ({ state, result } = next);
      rows.push({
        a: seq, b: cycleNo, c: ball.innings, d: ball.over, e: ball.ball, f: ball.striker, g: ball.nonStriker, h: ball.bowler, i: ball.batterRuns,
        j: ball.extras, k: ball.runs, l: ball.extrasType, m: ball.legalBall, n: ball.freeHit, o: ball.dismissal?.kind ?? null,
        p: ball.dismissal?.playerOut ?? null, q: ball.dismissal?.fielder ?? null, r: at(seq), s: comment(),
      });
      if (rows.length === 5000) save();
    }
    if (result !== null) {
      await pool.query(`UPDATE match_cycles SET result = $2, ended_at = $3 WHERE match_id = 'demo' AND cycle_no = $1`, [cycleNo, result, at(seq)]);
      continue;
    }
    const { innings } = state;
    save();
    await Promise.all(saves);
    await pool.query(
      `UPDATE matches SET cycle_no = $1, last_seq = $2, innings = $3, over_no = $4, score = $5, wickets = $6, legal_balls = $7, target = $8
       WHERE id = 'demo'`,
      [cycleNo, seq, innings.innings, innings.currentOver, innings.score, innings.wickets, innings.legalBalls, innings.target],
    );
    return;
  }
  throw new Error('The last ball ended a match. Choose another number of balls.');
}

/** Checks the text as it arrives, because a long history is too large to keep or to parse at once. */
class Reader {
  balls = 0;
  bytes = 0;
  isInOrder = true;
  tail = '';
  hash = createHash('sha256');
  constructor(count) {
    // Only the balls that were there from the start, so that two downloads can be compared.
    this.count = count;
  }
  read(chunk) {
    this.bytes += chunk.length;
    const text = this.tail + chunk.toString('latin1');
    const pattern = /\{"type":"ball","seq":(\d+),/g;
    let end = 0;
    let stop = -1;
    for (let found; (found = pattern.exec(text)); end = pattern.lastIndex) {
      this.balls++;
      if (Number(found[1]) !== this.balls) this.isInOrder = false;
      if (this.balls === this.count + 1) stop = found.index;
    }
    // The end may be the start of the next ball's first fields.
    const kept = Math.max(end, text.length - 40);
    if (!this.isHashed) this.hash.update(text.slice(0, stop >= 0 ? stop : kept), 'latin1');
    if (stop >= 0) this.isHashed = true;
    this.tail = text.slice(kept);
  }
}

/** With `keep`, the bytes are only counted now and checked later, so the clock doesn't include that. */
const download = (port, headers, { reader, keep = false } = {}) =>
  new Promise((resolve, reject) => {
    const started = performance.now();
    http.get({ host: 'localhost', port, path: PATH, headers, agent: false }, (response) => {
      const chunks = [];
      let bytes = 0;
      let first = 0;
      response.on('data', (chunk) => {
        first ||= performance.now() - started;
        bytes += chunk.length;
        if (keep) chunks.push(chunk);
        reader?.read(chunk);
      });
      response.on('error', reject);
      response.on('end', () => resolve({ status: response.statusCode, bytes, chunks, first, ms: performance.now() - started }));
    }).on('error', reject);
  });

async function unzip(chunks, reader) {
  const gunzip = createGunzip();
  gunzip.on('data', (chunk) => reader.read(chunk));
  const ended = new Promise((resolve, reject) => gunzip.on('end', resolve).on('error', reject));
  for (const chunk of chunks) gunzip.write(chunk);
  gunzip.end();
  await ended;
}

const gzipped = { 'Accept-Encoding': 'gzip' };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mb = (bytes) => (bytes / 1024 / 1024).toFixed(0);
const parts = ({ rss, heapTotal, heapUsed, external, arrayBuffers }) =>
  `${mb(rss)} MB in all: JavaScript heap ${mb(heapTotal)} (in use ${mb(heapUsed)}), buffers ${mb(arrayBuffers)}, other external ${mb(external - arrayBuffers)}, the rest ${mb(rss - heapTotal - external)}`;

async function measure(count, heapMb) {
  const failures = [];
  const check = (what, passed) => {
    console.log(`${passed ? 'ok  ' : 'FAIL'} ${what}`);
    if (!passed) failures.push(what);
  };
  const admin = new pg.Pool({ connectionString: testDatabaseUrl() });
  const pool = createPool(testDatabaseUrl(), {
    // Nothing here is worth waiting for the disk.
    options: `${options.options} -c synchronous_commit=off`, query_timeout: 120_000, connectionTimeoutMillis: 120_000,
  });
  let child;
  let browser;
  const sockets = [];
  try {
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`);
    const started = Date.now();
    await fill(pool, count);
    await pool.query('ANALYZE');
    console.log(`Filled ${count} balls in ${Math.round((Date.now() - started) / 1000)} s. Node's heap limit: ${heapMb ? `${heapMb} MB` : 'none'}.`);

    child = fork(new URL(import.meta.url), ['serve'], { execArgv: ['--expose-gc', ...(heapMb ? [`--max-old-space-size=${heapMb}`] : [])] });
    let hasStopped = false;
    child.once('exit', (code) => {
      hasStopped = true;
      if (code !== 0) console.log(`FAIL the server stopped by itself with code ${code}`);
    });
    const ask = (message) => new Promise((resolve, reject) => {
      if (hasStopped) return reject(new Error('The server has stopped'));
      const stopped = () => reject(new Error('The server has stopped'));
      child.once('exit', stopped);
      child.once('message', (reply) => {
        child.off('exit', stopped);
        resolve(reply);
      });
      if (message) child.send(message);
    });
    const { port } = await ask();

    // Every live client's delay for every ball, from the server's own time for it.
    const received = [];
    for (let n = 0; n < CLIENTS; n++) {
      const socket = new WebSocket(`ws://localhost:${port}/ws?matchId=demo`);
      const seqs = [];
      sockets.push({ socket, seqs });
      socket.on('message', (data) => {
        const ball = JSON.parse(String(data));
        if (ball.type !== 'ball') return;
        seqs.push(ball.seq);
        received.push({ time: Date.now(), late: Date.now() - Date.parse(ball.emittedAt) });
      });
      await new Promise((resolve) => socket.once('open', resolve));
    }
    const during = async (name, work) => {
      const before = (await ask('memory')).cpu;
      const from = Date.now();
      const result = await work();
      const until = Date.now();
      await sleep(INTERVAL_MS * 2);
      const late = received.filter(({ time }) => time >= from && time <= until + INTERVAL_MS).map((each) => each.late);
      const slowest = late.reduce((most, each) => Math.max(most, each), 0);
      const { max, cpu } = await ask('memory');
      const used = (cpu.user + cpu.system - before.user - before.system) / 1e6;
      console.log(`\n${name}`);
      console.log(`     live balls: ${late.length / CLIENTS} to each client, slowest ${slowest} ms; server memory peak so far ${max.toFixed(0)} MB, CPU ${used.toFixed(2)} s`);
      check(`every live ball within ${MAX_LATE_MS} ms`, late.length >= CLIENTS && slowest < MAX_LATE_MS);
      check(`memory under ${MAX_MEMORY_MB} MB`, max < MAX_MEMORY_MB);
      return result;
    };
    const say = ({ status, bytes, first, ms }) => console.log(`     ${status}, ${bytes.toLocaleString('en')} bytes, first after ${first.toFixed(0)} ms, all in ${(ms / 1000).toFixed(2)} s`);

    await during('Nothing downloading', () => sleep(3000));
    console.log(`     then: ${parts((await ask('memory')).peak)}`);
    const [cold, together] = await during('Two at once after a restart, gzip', () =>
      Promise.all([download(port, gzipped, { keep: true }), download(port, gzipped)]));
    say(cold);
    say(together);
    console.log(`     at the peak: ${parts((await ask('memory')).peak)}`);
    // The second is behind the first, so the two never share a block that is being made.
    for (const each of await during('Two at once, one started later, gzip', () =>
      Promise.all([download(port, gzipped), sleep(cold.ms / 3).then(() => download(port, gzipped))]))) say(each);
    const plainReader = new Reader(count);
    say(await during('Without gzip', () => download(port, {}, { reader: plainReader })));
    // They read the first bytes and then nothing more.
    const stalled = [];
    await during('17 clients that stop reading', async () => {
      for (let n = 0; n < 17; n++) stalled.push(http.get({ host: 'localhost', port, path: PATH, headers: gzipped, agent: false }).on('error', () => {}));
      await sleep(4000);
    });
    for (const request of stalled) request.destroy();
    console.log(`     at the peak of the whole run: ${parts((await ask('memory')).peak)}`);
    // Only now, because a forced collection would lower every peak after it.
    console.log(`     what is really kept: ${parts(await ask('collect'))}`);

    console.log('\nContents');
    browser = await chromium.launch({ channel: 'msedge' }).catch(() => chromium.launch({ channel: 'chrome' }));
    const page = await browser.newPage();
    await page.goto(`http://localhost:${port}/api/health`);
    const seen = await page.evaluate(async (path) => {
      const reader = (await fetch(path)).body.pipeThrough(new TextDecoderStream()).getReader();
      let balls = 0;
      let tail = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return balls;
        const text = tail + value;
        let end = 0;
        for (const found of text.matchAll(/\{"type":"ball","seq":(\d+),/g)) {
          if (Number(found[1]) !== ++balls) return -1;
          end = found.index + found[0].length;
        }
        tail = text.slice(Math.max(end, text.length - 40));
      }
    }, PATH);
    check(`a real browser reads all of it, each ball once and in order: ${seen}`, seen >= count);
    if (count > LARGE_BALLS) {
      // 23 have been counted.
      const codes = [];
      for (let n = 0; n < 8; n++) {
        const path = n % 2 ? PATH : `${PATH}?since=1`;
        codes.push(await new Promise((resolve, reject) => {
          const request = http.get({ host: 'localhost', port, path, headers: gzipped, agent: false }, (response) => {
            resolve(response.statusCode);
            response.on('error', () => {});
            request.destroy();
          }).on('error', reject);
        }));
      }
      check(`the 31st large download in an hour gets 429: ${codes.join(' ')}`, codes.at(-1) === 429 && codes.slice(0, -1).every((code) => code === 200));
    }
    const zipReader = new Reader(count);
    await unzip(cold.chunks, zipReader);
    check(`gzip: ${zipReader.balls} balls, each once and in order`, zipReader.isInOrder && zipReader.balls >= count);
    check('without gzip: the same balls with the same contents', plainReader.isInOrder && plainReader.hash.digest('hex') === zipReader.hash.digest('hex'));
    console.log(`     ${zipReader.bytes.toLocaleString('en')} bytes before compression, ${(zipReader.bytes / cold.bytes).toFixed(1)} times smaller after it`);
    check('no live client missed or repeated a ball', sockets.every(({ seqs }) => seqs.every((seq, index) => index === 0 || seq === seqs[index - 1] + 1)));
  } finally {
    await browser?.close();
    for (const { socket } of sockets) socket.terminate();
    if (child?.connected) {
      const gone = new Promise((resolve) => child.once('exit', resolve));
      child.send('stop');
      await gone;
    }
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await admin.end();
  }
  console.log(failures.length === 0 ? '\nPASS' : `\nFAIL: ${failures.join('; ')}`);
  process.exitCode = failures.length === 0 ? 0 : 1;
}

const args = process.argv.slice(2);
if (args[0] === 'serve') await serve();
else {
  const at = args.indexOf('--heap');
  await measure(Number(args.find((each, index) => /^\d+$/.test(each) && (at < 0 || index !== at + 1)) ?? 241_920), at < 0 ? HEAP_MB : Number(args[at + 1]));
}
