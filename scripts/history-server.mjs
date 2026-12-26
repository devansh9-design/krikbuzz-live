// Shared by test-history.mjs and test-catch-up.mjs: many stored balls, and a server for them that
// runs in a process of its own and reports its memory.

import { testDatabaseUrl } from '../dist/server/config.js';
import { createPool } from '../dist/server/db.js';
import { newCycle, nextDelivery, startMatch } from '../dist/server/match.js';
import { startServer } from '../dist/server/server.js';
import { openStores } from '../dist/server/store.js';

export const SCHEMA = 'history_test';
export const INTERVAL_MS = 500;
/** Render allows 512 MB. */
export const MAX_MEMORY_MB = 400;
/** As in the "start" script of package.json, in MB. */
export const HEAP_MB = 256;
export const options = { options: `-c search_path=${SCHEMA}` };

export async function serve() {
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
export async function fill(pool, wanted) {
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
