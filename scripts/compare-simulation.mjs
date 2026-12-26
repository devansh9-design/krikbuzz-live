// Plays 1,000 matches with fixed seeds and compares them with the Cricsheet figures in
// src/server/calibration.ts. It needs no data files. Run "npm run build" first.

const { SOURCE } = await import('../dist/server/calibration.js');
const { newCycle, nextDelivery, startMatch } = await import('../dist/server/match.js');

const MATCHES = 1000;
const LIMIT = 10;
const FIGURES = ['total', 'wickets', 'boundaries', 'extras'];

const sums = { first: {}, second: {} };
for (let n = 0; n < MATCHES; n++) {
  const cycle = newCycle(`calibration-${n}`, 1, 1);
  let state = startMatch(cycle);
  for (let seq = 1, result = null; result === null; seq++) {
    const next = nextDelivery(state, seq);
    const { ball } = next;
    ({ state, result } = next);
    const own = sums[ball.innings === 1 ? 'first' : 'second'];
    const values = [ball.runs, ball.wicket, ball.batterRuns >= 4, ball.extras];
    FIGURES.forEach((name, index) => (own[name] = (own[name] ?? 0) + Number(values[index])));
  }
}

let missed = 0;
const rows = Object.entries(SOURCE.perInnings).flatMap(([innings, source]) =>
  FIGURES.map((figure) => {
    const { first, second } = sums;
    const simulated = innings === 'both' ? (first[figure] + second[figure]) / 2 / MATCHES : sums[innings][figure] / MATCHES;
    const difference = (simulated / source[figure] - 1) * 100;
    // The target (SPEC 3.9) is for all innings together. The others are for information.
    if (innings === 'both' && Math.abs(difference) > LIMIT) missed++;
    return { innings, figure, source: source[figure], simulated: Number(simulated.toFixed(2)), 'difference %': Number(difference.toFixed(1)) };
  }),
);
console.log(`Cricsheet: ${SOURCE.matches} matches, seasons ${SOURCE.seasons.join(', ')}. Simulated: ${MATCHES}. Averages for one innings:`);
console.table(rows);
if (missed > 0) {
  console.error(`${missed} of the ${FIGURES.length} figures for both innings are more than ${LIMIT}% off.`);
  process.exitCode = 1;
}
