// Saving and reading predictions, and the leaderboard, on a real PostgreSQL.

import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createLimit } from '../src/server/limit.js';
import { openPredictions } from '../src/server/predictions.js';
import { BUCKETS, openOver, pointsFor } from '../src/shared/predictions.js';
import type { Ball, LeaderboardEntry } from '../src/shared/types.js';
import { addFans, bowlNext, newTestPool, range, SCHEMA, wipe } from './helpers.js';
import {
  app, bowlUntil, expectError, leaderboard, mine, nextOver, openApi, reach, read, send, stores,
} from './predictions-api.js';

const pool = newTestPool();
beforeEach(async () => {
  await wipe(pool);
  await openApi(pool);
});
afterAll(() => pool.end());

describe('rules', () => {
  it.each([
    [0, [10, 3, 0]], [5, [10, 3, 0]], [6, [3, 10, 3]], [10, [3, 10, 3]], [11, [0, 3, 10]], [36, [0, 3, 10]],
  ])('%i runs', (runs, points) => {
    expect(BUCKETS.map((bucket) => pointsFor(bucket, runs))).toEqual(points);
  });

  it('opens only the next over of a live match', () => {
    const at = (currentOver: number, status: 'live' | 'idle' | 'completed' = 'live') =>
      openOver({ status, currentInnings: 2, currentOver });
    expect(at(0)).toEqual({ innings: 2, over: 1 });
    expect(at(19)).toEqual({ innings: 2, over: 20 });
    expect([at(20), at(5, 'idle'), at(5, 'completed')]).toEqual([null, null, null]);
  });
});

describe('saving', () => {
  it('returns exactly the fields in SPEC 3.4', async () => {
    const [asha] = await addFans(pool, 'Asha');
    const response = await send(asha!, { innings: 1, over: 1, bucket: '6-10', points: 10, status: 'scored' });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/), matchId: 'demo', matchStartSeq: 1, innings: 1, over: 1,
      bucket: '6-10', status: 'pending', points: null, createdAt: expect.stringMatching(/^\d{4}-.*Z$/),
    });
    expect((await mine(asha!)).predictions).toEqual([response.json()]);
  });

  it('checks login, then the match, then the body', async () => {
    const [asha] = await addFans(pool, 'Asha');
    expectError(await send(null, '{', 'other'), 401, 'unauthorized');
    expectError(await send(asha!, '{', 'other'), 404, 'not_found');
    const good = { innings: 1, over: 1, bucket: '0-5' };
    for (const body of [
      undefined, '{', [], {}, { ...good, innings: 3 }, { ...good, innings: '1' }, { ...good, over: 0 },
      { ...good, over: 21 }, { ...good, over: 1.5 }, { ...good, over: '1' }, { ...good, over: null },
      { ...good, bucket: '11' }, { ...good, bucket: null }, { ...good, bucket: 'toString' },
    ]) expectError(await send(asha!, body), 400, 'invalid_request');
    expect((await mine(asha!)).predictions).toEqual([]);
  });

  it('accepts only the next over, from over 1 of each innings to over 20', async () => {
    const [asha] = await addFans(pool, 'Asha');
    const tryAll = async () => {
      const accepted: string[] = [];
      for (const innings of [1, 2] as const) {
        for (const over of range(1, 20)) {
          const response = await send(asha!, { innings, over, bucket: '0-5' });
          if (response.statusCode === 201) accepted.push(`${innings}.${over}`);
          else expectError(response, 409, 'over_not_open');
        }
      }
      return accepted;
    };
    expect(await tryAll()).toEqual(['1.1']);
    await bowlNext(stores.demo); // Even a wide would close it.
    expect(await tryAll()).toEqual(['1.2']);

    // Matches differ, so play on until each special over has come up.
    const seen = new Set<string>();
    while (seen.size < 3) {
      const ball = await bowlNext(stores.demo);
      const match = await stores.demo.getMatch();
      if (match.currentInnings === 2 && match.currentOver === 0 && !seen.has('second')) {
        expect(await tryAll()).toEqual(['2.1']);
        seen.add('second');
      }
      if (match.currentOver === 19 && !ball.result && !seen.has('last')) {
        expect(await tryAll()).toEqual([`${match.currentInnings}.20`]);
        seen.add('last');
      }
      if (match.currentOver === 20 && !ball.result && !seen.has('none')) {
        expect(await tryAll()).toEqual([]);
        seen.add('none');
      }
    }
  }, 60_000);

  it('refuses everything while sandbox is idle or completed', async () => {
    const [asha] = await addFans(pool, 'Asha');
    const first = { innings: 1, over: 1, bucket: '0-5' };
    expectError(await send(asha!, first, 'sandbox'), 409, 'over_not_open');
    expect(await mine(asha!, '', 'sandbox')).toEqual({ currentMatchStartSeq: 1, predictions: [] });
    await stores.sandbox.start({ seed: '5', scenario: 'all_out' });
    expect((await send(asha!, first, 'sandbox')).statusCode).toBe(201);
    const end = await bowlUntil(() => false, 'sandbox');
    for (const over of [1, end.over, Math.min(20, end.over + 1)]) {
      for (const innings of [1, 2]) {
        expectError(await send(asha!, { innings, over, bucket: '0-5' }, 'sandbox'), 409, 'over_not_open');
      }
    }
  });

  it('keeps the first pick, and stores one of 20 sent together', async () => {
    const [asha, ravi] = await addFans(pool, 'Asha', 'Ravi');
    const first = { innings: 1, over: 1 };
    expect((await send(asha!, { ...first, bucket: '0-5' })).statusCode).toBe(201);
    expectError(await send(asha!, { ...first, bucket: '11+' }), 409, 'prediction_exists');
    expect((await mine(asha!)).predictions.map(({ bucket }) => bucket)).toEqual(['0-5']);

    const all = await Promise.all(range(1, 20).map(() => send(ravi!, { ...first, bucket: '6-10' })));
    expect(all.filter((response) => response.statusCode === 201)).toHaveLength(1);
    for (const response of all) if (response.statusCode !== 201) expectError(response, 409, 'prediction_exists');
    expect((await mine(ravi!)).predictions).toHaveLength(1);
  });
});

describe('the lock', () => {
  /** Makes one kind of insert take 300 ms, with its row lock held. */
  const slow = (table: 'balls' | 'predictions') =>
    pool.query(`
      CREATE OR REPLACE FUNCTION ${SCHEMA}.slow() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN PERFORM pg_sleep(0.3); RETURN NEW; END $$;
      CREATE TRIGGER slow BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION ${SCHEMA}.slow()`);
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it("refuses a prediction sent while the over's first ball is being saved", async () => {
    const [asha] = await addFans(pool, 'Asha');
    await slow('balls');
    const ball = bowlNext(stores.demo);
    await wait(100);
    const response = await send(asha!, { innings: 1, over: 1, bucket: '0-5' });
    expectError(response, 409, 'over_not_open');
    await ball;
    expect((await mine(asha!)).predictions).toEqual([]);
  });

  it('makes the ball wait for a prediction that came first', async () => {
    const [asha] = await addFans(pool, 'Asha');
    await slow('predictions');
    const started = Date.now();
    const saving = send(asha!, { innings: 1, over: 1, bucket: '0-5' });
    await wait(100);
    const ball = await bowlNext(stores.demo);
    expect(Date.now() - started).toBeGreaterThan(290);
    const saved = await saving;
    expect(saved.statusCode).toBe(201);
    expect(Date.parse(saved.json().createdAt)).toBeLessThan(Date.parse(ball.emittedAt));
  });

  it('stores or refuses every prediction racing the first ball, never both or neither', async () => {
    const fans = await addFans(pool, ...range(1, 12).map((n) => `Fan ${n}`));
    // Refuses to store a prediction if the over already has a ball.
    await pool.query(`
      CREATE OR REPLACE FUNCTION ${SCHEMA}.too_late() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
        IF EXISTS (SELECT 1 FROM balls b WHERE b.match_id = NEW.match_id AND b.cycle_no = NEW.cycle_no
                   AND b.innings = NEW.innings AND b.over_no = NEW.over_no)
        THEN RAISE EXCEPTION 'too late'; END IF; RETURN NEW; END $$;
      CREATE TRIGGER too_late AFTER INSERT ON predictions FOR EACH ROW EXECUTE FUNCTION ${SCHEMA}.too_late()`);
    let stored = 0;
    let refused = 0;
    for (let round = 0; round < 25; round++) {
      const open = await nextOver();
      if (!open) {
        await reach(1, 1);
        continue;
      }
      // Up to the last ball before that over starts.
      while ((await stores.demo.getMatch()).legalBalls < (open.over - 1) * 6) await bowlNext(stores.demo);
      if (JSON.stringify(await nextOver()) !== JSON.stringify(open)) continue;
      // The match before may have had a prediction for the same over.
      const { matchStartSeq } = await stores.demo.getMatch();
      const [ball, ...responses] = await Promise.all([
        wait((round % 6) * 8).then(() => bowlNext(stores.demo)),
        ...fans.map((fan, index) => wait(index % 6).then(() => send(fan, { ...open, bucket: '6-10' }))),
      ]);
      expect(ball).toMatchObject(open);
      for (const [index, response] of responses.entries()) {
        const { predictions } = await mine(fans[index]!, `?matchStartSeq=${matchStartSeq}`);
        const isStored = predictions.some((each) => each.innings === open.innings && each.over === open.over);
        if (response.statusCode === 201) stored++;
        else {
          expectError(response, 409, 'over_not_open');
          refused++;
        }
        expect(isStored).toBe(response.statusCode === 201);
      }
    }
    // Otherwise the race was never close.
    expect(stored).toBeGreaterThan(10);
    expect(refused).toBeGreaterThan(10);
  }, 60_000);
});

describe('reading', () => {
  it("returns only the caller's own, newest first, for this match and the one before", async () => {
    const [asha, ravi] = await addFans(pool, 'Asha', 'Ravi');
    expectError(await read(null), 401, 'unauthorized');
    expectError(await read(null, '', 'other'), 401, 'unauthorized');
    expectError(await read(asha!, '', 'other'), 404, 'not_found');

    const starts = [1];
    for (let match = 0; match < 3; match++) {
      await send(asha!, { innings: 1, over: 1, bucket: '0-5' });
      await send(ravi!, { innings: 1, over: 1, bucket: '11+' });
      let end: Ball | null = null;
      // Whatever over the match ends in, its prediction is the last one made.
      while (!end?.result) {
        const open = await nextOver();
        if (open && open.over > 1) await send(asha!, { ...open, bucket: '6-10' });
        end = await bowlNext(stores.demo);
      }
      starts.push(end.seq + 1);

      const { currentMatchStartSeq, predictions } = await mine(asha!);
      expect(currentMatchStartSeq).toBe(end.seq + 1);
      // The next match has started, and the final over is there with its points.
      const final = predictions.find((each) => each.matchStartSeq === starts.at(-2) && each.innings === 2 && each.over === end.over);
      const balls = (await stores.demo.getBalls(starts.at(-2)! - 1, 1000));
      const runs = balls.filter((ball) => ball.innings === 2 && ball.over === end.over).reduce((sum, ball) => sum + ball.runs, 0);
      expect(final).toMatchObject({ status: 'scored', points: pointsFor(final!.bucket, runs) });
    }

    await send(asha!, { innings: 1, over: 1, bucket: '11+' }); // The same over, in the fourth match.
    const { predictions } = await mine(asha!);
    expect(predictions[0]).toMatchObject({ matchStartSeq: starts[3], over: 1, bucket: '11+', status: 'pending' });
    expect(new Set(predictions.map((each) => each.matchStartSeq))).toEqual(new Set([starts[3], starts[2]]));
    const times = predictions.map((each) => Date.parse(each.createdAt));
    expect(times).toEqual([...times].sort((a, b) => b - a));

    // Any match by its first seq, however old.
    const oldest = await mine(asha!, '?matchStartSeq=1');
    expect(oldest.currentMatchStartSeq).toBe(starts[3]);
    expect(oldest.predictions.length).toBeGreaterThan(5);
    expect(new Set(oldest.predictions.map((each) => each.matchStartSeq))).toEqual(new Set([1]));
    const ravis = await mine(ravi!, '?matchStartSeq=1');
    expect(ravis.predictions).toMatchObject([{ over: 1, bucket: '11+' }]);

    for (const seq of [0, 2, starts[1]! - 1, 999_999]) {
      expectError(await read(asha!, `?matchStartSeq=${seq}`), 404, 'not_found');
    }
    for (const seq of ['', '-1', '1.5', 'x', '1&matchStartSeq=1', '99999999999999999999']) {
      expectError(await read(asha!, `?matchStartSeq=${seq}`), 400, 'invalid_request');
    }
  }, 60_000);

  it('ranks by points, then exact predictions; full ties share a rank, by name', async () => {
    const names = ['Zoya', 'arjun', 'Bela', 'Chen', 'Dev', 'Pending', 'Void'];
    const fans = await addFans(pool, ...names);
    const add = async (name: string, points: (number | null)[], status = 'scored') => {
      for (const [index, value] of points.entries()) {
        await pool.query(
          `INSERT INTO predictions (user_id, match_id, cycle_no, innings, over_no, bucket, status, points)
           VALUES ($1, 'demo', 1, 1, $2, '0-5', $3, $4)`,
          [fans[names.indexOf(name)]!.id, index + 1, status, value],
        );
      }
    };
    await add('Dev', [10, 10]);
    await add('Bela', [10, 3, 3, 3]); // 19 with one exact
    await add('Zoya', [10, 0]);
    await add('arjun', [10]);
    await add('Chen', [0]);
    await add('Pending', [null], 'pending');
    await add('Void', [0], 'void');
    const response = await app.inject('/api/matches/demo/leaderboard');
    expect(response.statusCode).toBe(200);
    const row = (rank: number, name: string, points: number, correctPredictions: number) =>
      ({ rank, userId: fans[names.indexOf(name)]!.id, name, points, correctPredictions });
    expect(response.json()).toEqual({
      matchId: 'demo',
      leaderboard: [
        row(1, 'Dev', 20, 2), row(2, 'Bela', 19, 1), row(3, 'arjun', 10, 1), row(3, 'Zoya', 10, 1), row(5, 'Chen', 0, 0),
      ],
    });
    expect(response.body).not.toContain('@');

    // The same points, with fewer exact predictions, comes second.
    await pool.query('DELETE FROM predictions');
    await add('arjun', [3, 3, 3, 3, 3, 3, 3, 3, 3, 3]);
    await add('Zoya', [10, 10, 10]);
    expect((await leaderboard()).map(({ rank, name, points }) => [rank, name, points])).toEqual([[1, 'Zoya', 30], [2, 'arjun', 30]]);
    expectError(await app.inject('/api/matches/other/leaderboard'), 404, 'not_found');
  });

  it('returns the top entries plus one fan, with their real rank', async () => {
    const fans = await addFans(pool, ...range(1, 25).map((n) => `Fan ${String(n).padStart(2, '0')}`));
    // Fans 1 to 18 have a rank each. The other 7 are tied for 19th, across the end of the top 20.
    for (const [index, fan] of fans.entries()) {
      const exact = Math.max(1, 19 - index);
      await pool.query(
        `INSERT INTO predictions (user_id, match_id, cycle_no, innings, over_no, bucket, status, points)
         SELECT $1, 'demo', 1, 1, n, '0-5', 'scored', 10 FROM generate_series(1, $2::integer) AS n`,
        [fan.id, exact],
      );
    }
    const get = async (query = '') => (await app.inject(`/api/matches/demo/leaderboard${query}`)).json().leaderboard as LeaderboardEntry[];
    const all = await get();
    expect(all).toHaveLength(25);
    expect(all.map(({ rank }) => rank)).toEqual([...range(1, 18), ...Array(7).fill(19)]);

    expect(await get('?limit=20')).toEqual(all.slice(0, 20));
    // In the tie, but after the 20th row.
    expect(await get(`?limit=20&userId=${fans[24]!.id}`)).toEqual([...all.slice(0, 20), all[24]]);
    expect(all[24]).toMatchObject({ rank: 19, userId: fans[24]!.id });
    // Already among the first: not repeated.
    for (const index of [0, 19]) expect(await get(`?limit=20&userId=${fans[index]!.id}`)).toEqual(all.slice(0, 20));
    expect(await get(`?limit=3&userId=${fans[9]!.id}`)).toEqual([...all.slice(0, 3), all[9]]);
    expect(await get('?limit=1000')).toEqual(all);
    // Without a limit it stays complete.
    expect(await get(`?userId=${fans[24]!.id}`)).toEqual(all);
    const [newcomer] = await addFans(pool, 'No points');
    expect(await get(`?limit=20&userId=${newcomer!.id}`)).toEqual(all.slice(0, 20));
    for (const query of ['limit=0', 'limit=1001', 'limit=x', 'limit=5&limit=6', 'userId=x', 'userId=']) {
      expectError(await app.inject(`/api/matches/demo/leaderboard?${query}`), 400, 'invalid_request');
    }
  });

  it('shares one leaderboard read among requests that arrive together, but not after new points', async () => {
    let reads = 0;
    const counting = Object.assign(Object.create(pool), {
      query: (...args: Parameters<typeof pool.query>) => {
        reads++;
        return (pool.query as (...all: unknown[]) => unknown)(...args);
      },
    });
    const shared = openPredictions(counting, createLimit());
    await Promise.all(range(1, 50).map(() => shared.leaderboard('demo')));
    expect(reads).toBe(1);
    const before = shared.leaderboard('demo');
    shared.pointsChanged('demo');
    await Promise.all([before, shared.leaderboard('demo'), shared.leaderboard('demo'), shared.leaderboard('sandbox')]);
    expect(reads).toBe(4);
  });
});

describe('the shared limit', () => {
  it('runs at most 3 at once and 2 saves, and a waiting save lets reads pass', async () => {
    const limit = createLimit();
    const running = { read: 0, save: 0 };
    let most = 0;
    let mostSaves = 0;
    const order: string[] = [];
    const task = (kind: 'read' | 'save', name: string) =>
      limit(async () => {
        running[kind]++;
        order.push(name);
        most = Math.max(most, running.read + running.save);
        mostSaves = Math.max(mostSaves, running.save);
        await new Promise((resolve) => setTimeout(resolve, 5));
        running[kind]--;
        if (name.endsWith('7')) throw new Error('failed');
      }, kind).catch(() => undefined);
    await Promise.all([...range(1, 20).map((n) => task('save', `s${n}`)), ...range(1, 20).map((n) => task('read', `r${n}`))]);
    expect([most, mostSaves]).toEqual([3, 2]);
    expect(order.slice(0, 3)).toEqual(['s1', 's2', 'r1']);
    expect(order).toHaveLength(40);
  });
});
