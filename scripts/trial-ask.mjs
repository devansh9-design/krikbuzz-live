// npm run trial:ask
// Sends the 30 questions in ask-questions.json to the real Gemini, and compares what it chose, and
// what is left after the server's own checks, with what was wanted. Needs npm run build,
// GEMINI_API_KEY and its limits. Uses at least 30 of the day's requests, which a running server doesn't
// know about. Takes one to two minutes, because it stays within GEMINI_RPM.

import { readFileSync } from 'node:fs';

let modules;
try {
  modules = await Promise.all(['server/config', 'server/ai', 'server/ai-quota', 'server/ask', 'server/ask-words'].map((name) => import(`../dist/${name}.js`)));
} catch (error) {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  console.error('Run "npm run build" first.');
  process.exit(2);
}
const [{ aiSettings }, { createAi }, { createAiQuota }, { askGeminiToChoose, ASK_TIMEOUT_MS }, { check, readQuestion }] = modules;

const QUOTA_CHECK_MS = 1_000;
const GIVE_UP_AFTER_MS = 5 * 60_000;
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let settings;
try {
  settings = aiSettings();
} catch (error) {
  console.error(error.message);
  process.exit(2);
}
if (!settings) {
  console.error('GEMINI_API_KEY is not set, so there is nothing to test. See "Setup" in README.md.');
  process.exit(2);
}

const { teams, questions } = JSON.parse(readFileSync(new URL('ask-questions.json', import.meta.url), 'utf8'));
let problem = '';
const ai = createAi({
  settings,
  // The whole day may be used, because the limit a day is the server's own business.
  quota: createAiQuota({ ...settings, rpd: 1e6 }),
  onFailure: (reason, status) => (problem = status ? `${reason}, HTTP ${status}` : reason),
});

const show = (choice) =>
  !choice || choice === 'none' ? 'none' : [choice.query, choice.player, choice.over && `over ${choice.over}`, choice.innings && `innings ${choice.innings}`].filter(Boolean).join(', ');
/** Which innings a team means is worked out by the server, so it counts only when words name it. */
const sameQuery = (a, b) => a === null || b === null ? a === b : a.query === b.query && a.player === b.player && a.over === b.over && (a.innings ?? null) === (b.innings ?? null);

console.log(`Asking ${settings.model} ${questions.length} questions, at most ${settings.rpm} a minute…\n`);
const started = Date.now();
const times = [];
let busy = 0;
const mistakes = { wrongAnswer: 0, refusedWrongly: 0, noReply: 0, savedByServer: 0 };
for (const { question, wanted } of questions) {
  let choice, reply, ms;
  let wasBusy = false;
  for (;;) {
    if (Date.now() - started > GIVE_UP_AFTER_MS) {
      console.error('\nGave up after 5 minutes: Google keeps asking to wait.');
      process.exit(1);
    }
    problem = '';
    const sentAt = performance.now();
    ({ choice, reply } = await askGeminiToChoose(ai, question, teams));
    ms = Math.round(performance.now() - sentAt);
    // Not sent, because this minute is full or Google asked to wait.
    if (reply.outcome === 'failed' && problem === '') await pause(QUOTA_CHECK_MS);
    // Asked once more, because a busy Google says nothing about the question.
    else if (!wasBusy && /HTTP (429|5\d\d)/.test(problem)) {
      wasBusy = true;
      busy++;
    } else break;
  }
  times.push(ms);
  const named = readQuestion(question, teams);
  const checked = choice === undefined || choice === 'none' ? null : check(choice, named, { teams, balls: [], isCompleted: false, asOfSeq: 0 });
  const final = typeof checked === 'string' ? null : checked;
  let verdict = 'ok';
  if (choice === undefined) {
    mistakes.noReply++;
    verdict = `NO REPLY: ${problem || reply.outcome}. Keywords would be used`;
  } else if (!sameQuery(final, wanted)) {
    if (final === null) {
      mistakes.refusedWrongly++;
      verdict = `MISTAKE: refused, wanted ${show(wanted)}`;
    } else {
      mistakes.wrongAnswer++;
      verdict = `MISTAKE: would answer ${show(final)}, wanted ${show(wanted)}`;
    }
  } else if (wanted === null && choice !== 'none') {
    mistakes.savedByServer++;
    verdict = "ok: the server's check refused it";
  }
  console.log(`${String(ms).padStart(6)} ms  ${question}\n           Gemini: ${show(choice)}  ${verdict}`);
}

times.sort((a, b) => a - b);
console.log(`\nTime: median ${times[Math.floor(times.length / 2)]} ms, slowest ${times.at(-1)} ms, limit ${ASK_TIMEOUT_MS} ms`);
console.log(`Google was busy ${busy} times, and was asked once more. Answered the wrong thing: ${mistakes.wrongAnswer}. Refused wrongly: ${mistakes.refusedWrongly}. No usable reply: ${mistakes.noReply}. Stopped by the server's checks: ${mistakes.savedByServer}.`);
const right = questions.length - mistakes.wrongAnswer - mistakes.refusedWrongly - mistakes.noReply;
console.log(`${right} of ${questions.length} as wanted.`);
// A wrong refusal is a nuisance. Answering something else is a failure.
console.log(mistakes.wrongAnswer === 0 ? 'PASS' : 'FAIL');
process.exitCode = mistakes.wrongAnswer === 0 ? 0 : 1;
