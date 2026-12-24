// TEMPORARY: npm run bowl -- 130. Remove in feature 3, when the timer replaces it.
// Uses the same transaction as the button, so it is safe while the server is running.

import { databaseUrl } from './config.js';
import { createPool } from './db.js';
import { reportStartupError } from './startup.js';
import { openStore } from './store.js';

const MAX_BALLS = 100_000;

async function main(): Promise<void> {
  const count = Number(process.argv[2] ?? 1);
  if (!Number.isInteger(count) || count < 1 || count > MAX_BALLS) {
    console.error(`Give a whole number of balls from 1 to ${MAX_BALLS}, such as: npm run bowl -- 130`);
    process.exitCode = 1;
    return;
  }
  const pool = createPool(databaseUrl());
  try {
    const store = await openStore(pool);
    for (let bowled = 0; bowled < count; bowled++) {
      const { ball, match } = await store.bowl();
      if (ball.result) {
        console.log(`Ball ${ball.seq}: ${ball.result}. Next: ${match.team1} v ${match.team2}`);
      } else if (match.currentInnings === 2 && match.legalBalls === 0 && ball.innings === 1) {
        console.log(`Ball ${ball.seq}: end of innings 1. ${match.battingTeam} need ${match.target}`);
      }
    }
    const match = await store.getMatch();
    console.log(
      `Bowled ${count}. Last ball ${match.lastSeq}. Innings ${match.currentInnings}: ` +
        `${match.battingTeam} ${match.score}/${match.wickets} in ${match.overs} overs`,
    );
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  reportStartupError(error);
  process.exitCode = 1;
});
