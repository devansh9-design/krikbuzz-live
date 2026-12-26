// Scoring overs, and settling those that another server left, on a real PostgreSQL.

import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { openStore } from '../src/server/store.js';
import { BUCKETS, bucketOf, openOver, pointsFor } from '../src/shared/predictions.js';
import type { Ball, Prediction, Scenario } from '../src/shared/types.js';
import { addFans, bowlNext, newTestPool, range, SCHEMA, wipe, type Fan } from './helpers.js';
import { bowlUntil, leaderboard, mine, nextOver, openApi, reach, send, stores } from './predictions-api.js';

const pool = newTestPool();
beforeEach(async () => {
  await wipe(pool);
  await openApi(pool);
});
afterAll(() => pool.end());

/** Plays a sandbox match in which one fan always picks each bucket, for every open over. */
async function playPredicted(fans: Fan[], seed: string, scenario: Scenario): Promise<Ball[]> {
  await stores.sandbox.start({ seed, scenario });
  const balls: Ball[] = [];
  let predicted = '';
  while (!balls.at(-1)?.result) {
    const open = openOver(await stores.sandbox.getMatch());
    if (open && predicted !== JSON.stringify(open)) {
      predicted = JSON.stringify(open);
      for (const [index, bucket] of BUCKETS.entries()) {
        expect((await send(fans[index]!, { ...open, bucket }, 'sandbox')).statusCode).toBe(201);
      }
    }
    balls.push(await bowlNext(stores.sandbox));
  }
  return balls;
}

/** What a prediction must have become, worked out from the balls alone. */
function expected(balls: Ball[], { innings, over, bucket }: Pick<Prediction, 'innings' | 'over' | 'bucket'>) {
  const own = balls.filter((ball) => ball.innings === innings && ball.over === over);
  if (own.length === 0) return { status: 'void', points: 0 };
  return { status: 'scored', points: pointsFor(bucket, own.reduce((sum, ball) => sum + ball.runs, 0)) };
}

describe('scoring', () => {
  it('gives the right points for totals of 0, 5, 6, 10 and 11 against every bucket', async () => {
    const fans = await addFans(pool, 'A', 'B', 'C');
    const totals = [0, 5, 6, 10, 11];
    // Rewrites the runs of the first five overs as they are stored.
    await pool.query(`
      CREATE OR REPLACE FUNCTION ${SCHEMA}.fix_runs() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        NEW.batter_runs := CASE WHEN NEW.legal_ball AND NEW.ball_no = 1
          THEN (ARRAY[${totals}])[NEW.over_no] ELSE 0 END;
        NEW.runs := NEW.batter_runs; NEW.extras := 0; NEW.extras_type := NULL; NEW.legal_ball := true;
        RETURN NEW; END $$;
      CREATE TRIGGER fix_runs BEFORE INSERT ON balls
        FOR EACH ROW WHEN (NEW.over_no <= 5) EXECUTE FUNCTION ${SCHEMA}.fix_runs()`);
    for (const over of range(1, 5)) {
      for (const [index, bucket] of BUCKETS.entries()) await send(fans[index]!, { innings: 1, over, bucket });
      await bowlUntil((ball) => ball.legalBall && ball.ball === 6);
    }
    for (const [index, bucket] of BUCKETS.entries()) {
      const points = (await mine(fans[index]!)).predictions.reverse().map((each) => each.points);
      expect(points, bucket).toEqual({ '0-5': [10, 10, 3, 3, 0], '6-10': [3, 3, 10, 10, 3], '11+': [0, 0, 3, 3, 10] }[bucket]);
    }
  });

  it('is right for every over of whole matches: extras, short overs and void overs', async () => {
    const fans = await addFans(pool, 'A', 'B', 'C');
    const seen = { withExtras: 0, short: 0, void: 0 };
    const recount = new Map(fans.map((fan) => [fan.id, { points: 0, exact: 0 }]));
    for (const [seed, scenario] of [['1', 'extras'], ['5', 'all_out'], ['9', 'tie'], ['2', 'standard'], ['3', 'all_out']] as const) {
      const balls = await playPredicted(fans, seed, scenario);
      for (const fan of fans) {
        const { predictions } = await mine(fan, `?matchStartSeq=${balls[0]!.seq}`, 'sandbox');
        for (const each of predictions) {
          const right = expected(balls, each);
          expect({ status: each.status, points: each.points }, `${scenario} ${each.innings}.${each.over}`).toEqual(right);
          const own = balls.filter((ball) => ball.innings === each.innings && ball.over === each.over);
          if (own.length === 0) seen.void++;
          else if (own.filter((ball) => ball.legalBall).length < 6) seen.short++;
          const withoutExtras = own.reduce((sum, ball) => sum + ball.batterRuns, 0);
          const total = own.reduce((sum, ball) => sum + ball.runs, 0);
          if (bucketOf(withoutExtras) !== bucketOf(total)) seen.withExtras++;
          if (right.status === 'scored') {
            const sum = recount.get(fan.id)!;
            sum.points += right.points;
            if (right.points === 10) sum.exact++;
          }
        }
      }
    }
    expect(Math.min(seen.withExtras, seen.short, seen.void)).toBeGreaterThan(0);

    const table = await leaderboard('sandbox');
    expect(table).toHaveLength(3);
    for (const entry of table) {
      expect(recount.get(entry.userId)).toEqual({ points: entry.points, exact: entry.correctPredictions });
    }
    expect(table.map(({ points }) => points)).toEqual(table.map(({ points }) => points).sort((a, b) => b - a));
    expect(await leaderboard()).toEqual([]); // demo is separate
  }, 60_000);

  it('saves neither the ball nor the points in a crash just before the commit, then scores once', async () => {
    const [asha] = await addFans(pool, 'Asha');
    await send(asha!, { innings: 1, over: 1, bucket: '0-5' });
    // Fails at the commit of the first ball that has scored something.
    await pool.query(`
      CREATE OR REPLACE FUNCTION ${SCHEMA}.crash() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'crash'; END $$;
      CREATE CONSTRAINT TRIGGER crash AFTER UPDATE ON predictions DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION ${SCHEMA}.crash()`);
    let before = 0;
    const failure = await (async () => {
      for (;;) {
        before = (await stores.demo.getLast()).seq;
        await bowlNext(stores.demo);
      }
    })().catch((error: Error) => error.message);
    expect(failure).toBe('crash');
    expect((await stores.demo.getLast()).seq).toBe(before);
    expect((await mine(asha!)).predictions[0]).toMatchObject({ status: 'pending', points: null });

    await pool.query('DROP TRIGGER crash ON predictions');
    const last = await bowlNext(await openStore(pool)); // a restarted server
    expect(last).toMatchObject({ seq: before + 1, ball: 6 });
    const { points } = expected(await stores.demo.getBalls(0, 100), { innings: 1, over: 1, bucket: '0-5' });
    expect((await mine(asha!)).predictions[0]).toMatchObject({ status: 'scored', points });
    expect(await leaderboard()).toMatchObject([{ points }]);
  });

  it('never changes a settled prediction again, even when others in that over are still pending', async () => {
    const [asha, ravi] = await addFans(pool, 'Asha', 'Ravi');
    for (const fan of [asha!, ravi!]) await send(fan, { innings: 1, over: 1, bucket: '0-5' });
    await reach(1, 2);
    const right = (await mine(ravi!)).predictions;
    // Points that scoring this over again would change.
    await pool.query(
      `UPDATE predictions SET points = CASE WHEN points = 10 THEN 0 ELSE 10 END WHERE user_id = $1`, [asha!.id],
    );
    await pool.query(`UPDATE predictions SET status = 'pending', points = NULL WHERE user_id = $1`, [ravi!.id]);
    const before = (await mine(asha!)).predictions;
    const restarted = await openStore(pool);
    await Promise.all([restarted.settle(), (await openStore(pool)).settle()]);
    await reach(1, 4);
    expect((await mine(asha!)).predictions).toEqual(before);
    expect((await mine(ravi!)).predictions).toEqual(right);
  });
});

describe('overs bowled by a server that does not score', () => {
  it('are settled at startup and after the next over, across a match change', async () => {
    const fans = await addFans(pool, 'A', 'B', 'C');
    // Updates from connections with this name do nothing, as in the server from before.
    const oldPool = newTestPool({ application_name: 'old_server' });
    await pool.query(`
      CREATE OR REPLACE FUNCTION ${SCHEMA}.skip_old() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF current_setting('application_name') = 'old_server' THEN RETURN NULL; END IF; RETURN NEW; END $$;
      CREATE TRIGGER skip_old BEFORE UPDATE ON predictions FOR EACH ROW EXECUTE FUNCTION ${SCHEMA}.skip_old()`);
    try {
      const old = await openStore(oldPool);
      const all: Ball[] = [];
      const predict = async () => {
        const open = await nextOver();
        if (open) for (const [index, bucket] of BUCKETS.entries()) await send(fans[index]!, { ...open, bucket });
      };
      const check = async () => {
        const open = await nextOver();
        for (const fan of fans) {
          const starts = [1, ...all.filter((ball) => ball.result).map((ball) => ball.seq + 1)];
          for (const [index, start] of starts.entries()) {
            const balls = all.filter((ball) => ball.seq >= start && ball.seq < (starts[index + 1] ?? Infinity));
            const { predictions } = await mine(fan, `?matchStartSeq=${start}`);
            for (const each of predictions) {
              const last = all.at(-1)!;
              const isCurrent = index === starts.length - 1 && !last.result;
              const isRunning = isCurrent && each.innings === last.innings && each.over === last.over
                && !(last.legalBall && last.ball === 6);
              const isNext = index === starts.length - 1 && each.innings === open?.innings && each.over === open.over;
              if (isRunning || isNext) expect(each.status).toBe('pending');
              else expect({ status: each.status, points: each.points }).toEqual(expected(balls, each));
            }
          }
        }
      };
      const oldBowls = async () => {
        await predict();
        all.push(await bowlNext(old));
      };

      while (!all.at(-1)?.result) await oldBowls();
      for (let n = 0; n < 9; n++) await oldBowls();
      // The old server has settled none of them, however short the match was.
      const { rows: [made] } = await pool.query(
        `SELECT count(*)::int AS all, count(*) FILTER (WHERE status = 'pending')::int AS pending
         FROM predictions WHERE user_id = ANY($1)`,
        [fans.map(({ id }) => id)],
      );
      expect(made.all).toBeGreaterThan(0);
      expect(made.pending).toBe(made.all);
      const restarted = await openStore(pool);
      await restarted.settle();
      await check();

      // Then the old server bowls on, and this one settles again.
      while ((await stores.demo.getMatch()).currentOver < 4) await oldBowls();
      await restarted.settle();
      await check();
    } finally {
      await oldPool.end();
    }
  }, 60_000);

  it('reads only the part of the index after what is already settled', async () => {
    const client = await pool.connect();
    try {
      await client.query('SET enable_seqscan = off');
      const { rows } = await client.query(
        `EXPLAIN SELECT DISTINCT cycle_no, innings, over_no FROM predictions
         WHERE match_id = 'demo' AND status = 'pending'
           AND (cycle_no, innings, over_no) >= (3::integer, 1::smallint, 4::smallint)
           AND (cycle_no, innings, over_no) < (3::integer, 1::smallint, 6::smallint)`,
      );
      const plan = rows.map((row) => row['QUERY PLAN']).join('\n');
      expect(plan).toMatch(/predictions_over/);
      expect(plan).toMatch(/Index Cond: .*ROW\(3, .*ROW\(3, /);
    } finally {
      await client.query('RESET enable_seqscan');
      client.release();
    }
  });
});
