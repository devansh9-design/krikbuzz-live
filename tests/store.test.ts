// These run against a real PostgreSQL: the database in TEST_DATABASE_URL.

import type pg from 'pg';
import { afterAll, beforeEach, expect, it } from 'vitest';
import { newCycle, nextDelivery, startMatch } from '../src/server/match.js';
import { openStore, type MatchStore } from '../src/server/store.js';
import type { Ball } from '../src/shared/types.js';
import { bowlNext, newTestPool, SCHEMA, wipe } from './helpers.js';

const pool = newTestPool();
let store: MatchStore;

beforeEach(async () => {
  await wipe(pool);
  store = await openStore(pool);
});
afterAll(() => pool.end());

const count = async (sql: string) => Number((await pool.query(sql)).rows[0].count);

async function playToResult(from: MatchStore): Promise<Ball[]> {
  const balls: Ball[] = [];
  do balls.push(await bowlNext(from));
  while (balls.at(-1)!.result === null);
  return balls;
}

/** Recounts every match from its balls alone and compares it with what was stored. */
async function checkHistory(db: pg.Pool) {
  const gaps = await db.query(
    `SELECT count(*)::int AS balls, min(seq)::int AS first, max(seq)::int AS last,
       (SELECT last_seq::int FROM matches) AS last_seq FROM balls`,
  );
  const { balls, first, last, last_seq } = gaps.rows[0];
  expect({ first, last, last_seq }).toEqual({ first: 1, last: balls, last_seq: balls });

  const { rows: strays } = await db.query(
    `SELECT b.seq FROM balls b JOIN match_cycles c USING (match_id, cycle_no)
     LEFT JOIN match_cycles n ON n.match_id = c.match_id AND n.cycle_no = c.cycle_no + 1
     WHERE b.seq < c.first_seq OR b.seq >= n.first_seq`,
  );
  expect(strays).toEqual([]);

  const { rows: current } = await db.query(
    `SELECT m.score, m.wickets, m.legal_balls, m.over_no,
       coalesce(sum(b.runs), 0)::int AS runs, count(b.wicket_kind)::int AS outs,
       (count(*) FILTER (WHERE b.legal_ball))::int AS legal, coalesce(max(b.over_no), 0) AS over
     FROM matches m LEFT JOIN balls b
       ON b.match_id = m.id AND b.cycle_no = m.cycle_no AND b.innings = m.innings
     GROUP BY m.id`,
  );
  const now = current[0];
  expect([now.score, now.wickets, now.legal_balls, now.over_no]).toEqual([
    now.runs, now.outs, now.legal, now.over,
  ]);
}

it('starts with one match and no balls, and opening again changes nothing', async () => {
  const before = await store.getMatch();
  expect(before).toMatchObject({
    id: 'demo', status: 'live', mode: 'simulation', currentInnings: 1, currentOver: 0, score: 0,
    wickets: 0, legalBalls: 0, runRate: 0, target: null, lastSeq: 0, matchStartSeq: 1,
    lastResult: null, overs: '0.0',
  });
  await Promise.all([openStore(pool), openStore(pool), openStore(pool)]);
  expect(await store.getMatch()).toEqual(before);
  expect(await count('SELECT count(*) FROM match_cycles')).toBe(1);
});

it('sets up an empty database once when several servers start together', async () => {
  await wipe(pool);
  await Promise.all(Array.from({ length: 5 }, () => openStore(pool)));
  expect(await count('SELECT count(*) FROM match_cycles')).toBe(1);
});

it('creates only the tables built so far and the list of migrations', async () => {
  const { rows } = await pool.query(
    `SELECT tablename FROM pg_tables WHERE schemaname = $1 ORDER BY tablename`,
    [SCHEMA],
  );
  expect(rows.map((row) => row.tablename)).toEqual([
    'ai_usage', 'balls', 'chat_messages', 'match_cycles', 'matches', 'predictions', 'schema_migrations', 'users',
  ]);
});

it('upgrades a database from before migrations, keeping its balls', async () => {
  for (let n = 0; n < 5; n++) await bowlNext(store);
  const before = await store.getBalls(0, 10);
  await pool.query('DROP TABLE schema_migrations, ai_usage, chat_messages, predictions, users');
  const upgraded = await openStore(pool);
  expect(await upgraded.getBalls(0, 10)).toEqual(before);
  expect(await bowlNext(upgraded)).toMatchObject({ seq: 6 });
});

it('starts while another server holds the match, when there is nothing to migrate', async () => {
  // Any schema change would need a lock that this open transaction refuses.
  const client = await pool.connect();
  try {
    await client.query('BEGIN; SELECT * FROM matches, match_cycles');
    await openStore(pool);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});

it('lets no other database user read a table, even when allowed to select', async () => {
  const client = await pool.connect();
  try {
    await client.query(`BEGIN; CREATE ROLE ${SCHEMA}_api; GRANT USAGE ON SCHEMA ${SCHEMA} TO ${SCHEMA}_api;
      GRANT SELECT ON ALL TABLES IN SCHEMA ${SCHEMA} TO ${SCHEMA}_api`);
    expect((await client.query('SELECT * FROM match_cycles')).rows).toHaveLength(1);
    await client.query(`SET LOCAL ROLE ${SCHEMA}_api`);
    for (const table of ['matches', 'match_cycles', 'balls', 'schema_migrations', 'users', 'predictions', 'chat_messages', 'ai_usage']) {
      expect((await client.query(`SELECT * FROM ${table}`)).rows).toEqual([]);
    }
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
});

it('plays three matches in a row and stores exactly what it returned', async () => {
  const returned: Ball[] = [];
  const results: string[] = [];
  for (let n = 1; n <= 3; n++) {
    const balls = await playToResult(store);
    returned.push(...balls);
    results.push(balls.at(-1)!.result!);
    expect(new Set(balls.map((ball) => ball.innings))).toEqual(new Set([1, 2]));

    // The next match starts in the same step as the result.
    expect(await store.getMatch()).toMatchObject({
      status: 'live', currentInnings: 1, currentOver: 0, score: 0, wickets: 0, legalBalls: 0,
      target: null, lastSeq: returned.length, matchStartSeq: returned.length + 1,
      lastResult: results.at(-1),
    });
  }

  expect(await store.getBalls(0, 5000)).toEqual(returned);
  await checkHistory(pool);

  const { rows } = await pool.query('SELECT seed, result, ended_at FROM match_cycles ORDER BY cycle_no');
  expect(rows.map((row) => row.result)).toEqual([...results, null]);
  expect(new Set(rows.map((row) => row.seed)).size).toBe(4);
  expect(rows[3].ended_at).toBeNull();
}, 60_000);

it('moves to the second innings with its target in one step', async () => {
  let runs = 0;
  let ball: Ball;
  let match;
  do {
    ball = await bowlNext(store);
    match = await store.getMatch();
    runs += ball.runs;
  } while (match.currentInnings === 1);
  expect(ball).toMatchObject({ innings: 1, result: null });
  expect(match).toMatchObject({ target: runs + 1, score: 0, wickets: 0, currentOver: 0 });
  expect(match.battingTeam).not.toBe(ball.battingTeam);
}, 30_000);

it('restarted before every ball, still plays the uninterrupted match', async () => {
  const { rows } = await pool.query('SELECT seed FROM match_cycles');
  const cycle = newCycle(rows[0].seed, 1, 1);
  const expected = [];
  for (let state = startMatch(cycle), result = null as string | null; result === null; ) {
    const next = nextDelivery(state, expected.length + 1);
    expected.push({ ...next.ball, result: next.result });
    ({ state, result } = next);
  }

  // A new store has nothing in memory, exactly like a new server.
  const played = [];
  for (let n = 0; n < expected.length; n++) {
    const { emittedAt: _time, ...ball } = await bowlNext(await openStore(pool));
    played.push(ball);
  }
  expect(played).toEqual(expected);

  // And once more, just after the match changed.
  const ball = await bowlNext(await openStore(pool));
  expect(ball).toMatchObject({ seq: expected.length + 1, innings: 1, over: 1, ball: 1 });
  await checkHistory(pool);
}, 60_000);

it('gives one continuous stream when four servers bowl at once', async () => {
  const pools = Array.from({ length: 4 }, newTestPool);
  try {
    const servers = await Promise.all(pools.map((other) => openStore(other)));
    const bowled: Ball[] = [];
    let stale = 0;
    await Promise.all(
      servers.map(async (server) => {
        for (;;) {
          const { seq } = await server.getLast();
          if (seq >= 800) return;
          const ball = await server.bowl(seq);
          if (ball === 'stale') stale++;
          else if (ball !== 'idle') bowled.push(ball);
        }
      }),
    );
    expect(stale).toBeGreaterThan(0);
    bowled.sort((a, b) => a.seq - b.seq);
    expect(bowled.map((ball) => ball.seq)).toEqual(Array.from({ length: 800 }, (_, i) => i + 1));
    expect(await store.getBalls(0, 5000)).toEqual(bowled);
    await checkHistory(pool);
    // Rebuilding checks that every ball follows legally from the ones before it.
    await bowlNext(await openStore(pool));
  } finally {
    await Promise.all(pools.map((other) => other.end()));
  }
}, 60_000);

it('saves nothing if any step fails, then bowls the same ball', async () => {
  // Find where the match ends by playing it once from its seed.
  const { rows } = await pool.query('SELECT seed FROM match_cycles');
  let state = startMatch(newCycle(rows[0].seed, 1, 1));
  let lastSeq = 0;
  let expected;
  do {
    expected = nextDelivery(state, ++lastSeq);
    state = expected.state;
  } while (expected.result === null);
  for (let seq = 1; seq < lastSeq; seq++) await bowlNext(store);

  // Fail at the last write, after the ball, the result and the next match were written.
  await pool.query(`
    CREATE FUNCTION pg_temp_fail() RETURNS trigger LANGUAGE plpgsql
      AS $$ BEGIN RAISE EXCEPTION 'forced failure'; END $$;
    CREATE TRIGGER fail BEFORE UPDATE ON matches FOR EACH ROW EXECUTE FUNCTION pg_temp_fail();`);
  const before = await store.getMatch();
  try {
    await expect(bowlNext(store)).rejects.toThrow('forced failure');
  } finally {
    await pool.query('DROP TRIGGER fail ON matches; DROP FUNCTION pg_temp_fail()');
  }
  expect(await store.getMatch()).toEqual(before);
  expect(await count('SELECT count(*) FROM balls')).toBe(lastSeq - 1);
  expect(await count('SELECT count(*) FROM match_cycles WHERE result IS NOT NULL')).toBe(0);

  const ball = await bowlNext(store);
  expect(ball).toMatchObject({ ...expected.ball, result: expected.result });
  await checkHistory(pool);
}, 30_000);

it('recovers when the database drops every connection', async () => {
  const other = newTestPool();
  const lost: string[] = [];
  other.on('error', (error) => lost.push(error.message));
  try {
    const server = await openStore(other);
    for (let n = 0; n < 10; n++) await bowlNext(server);
    const admin = await pool.query(
      `SELECT count(pg_terminate_backend(pid)) FROM pg_stat_activity
       WHERE application_name = '${SCHEMA}' AND pid <> pg_backend_pid()`,
    );
    expect(Number(admin.rows[0].count)).toBeGreaterThan(0);
    const next = await bowlNext(server).catch(() => bowlNext(server));
    expect(next.seq).toBe(11);
    await checkHistory(pool);
  } finally {
    await other.end();
  }
});

it('saves nothing and says "stale" when the last ball is not the expected one', async () => {
  for (let n = 0; n < 3; n++) await bowlNext(store);
  const before = await store.getMatch();
  for (const wrong of [0, 2, 4]) expect(await store.bowl(wrong)).toBe('stale');
  expect(await store.getMatch()).toEqual(before);
  expect(await store.bowl(3)).toMatchObject({ seq: 4 });
});

it('refuses to continue from damaged history', async () => {
  for (let n = 0; n < 20; n++) await bowlNext(store);
  await pool.query('DELETE FROM balls WHERE seq = 10');
  await expect(bowlNext(await openStore(pool))).rejects.toThrow('Stored ball');
  await expect(bowlNext(await openStore(pool))).rejects.toThrow('Stored ball');
  expect(await count('SELECT count(*) FROM balls')).toBe(19);
});
