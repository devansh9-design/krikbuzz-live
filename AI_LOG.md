# AI log

Prompts given to the AI assistant (Claude Code, Claude Opus 5.6) and its responses, from 23 Dec 2026 onwards. 

**How entries are kept**

- Oldest first, one entry for each exchange. Times are IST.
- Prompts are copied word for word. Responses are the assistant's final reply; its working steps are left out.
- Passwords, API keys, email addresses and other private details are replaced with `[removed]`, because this repo is meant to be public.

---


## 23 Dec 2026, feature 1: bowl one ball

**Prompt**

````text
Read SPEC.md sections 3.1, 3.4, 3.7 and 3.9 first. SPEC.md is the source of truth.

Build only this: I click "Bowl next ball" → the server simulates one delivery → that ball and the updated score appear on screen.

STACK
TypeScript, Node, Fastify, React with Vite. One Node service serves both the API and the built web app. Use Vitest for tests.

BUILD
1. Shared types: Ball and Match, exactly as in SPEC 3.4, used by both server and web app.
2. Simulator: a pure function. Seed, seq and match state go in; one delivery and the new state come out. No clock, network or Math.random inside it.
   - Use placeholder probabilities for the three phases, in their own file, labelled as placeholders.
   - Outcomes: 0, 1, 2, 3, 4, 6, wicket, wide, no-ball, bye, leg-bye.
   - Follow SPEC 3.7 for strike changes, extras, free hits, ball numbering and bowler limits.
   - On a free hit, run-out is the only possible wicket.
   - A new batter takes the place of whoever is out. A run-out scores 0 runs.
3. Two fictional squads of 11 in one file, each with at least 5 bowlers.
4. First innings only. It ends at 20 overs or 10 wickets.
5. State lives in memory. Choose a random seed at startup; never log it or return it.
6. API:
   - GET /api/health → { "status": "ok" }
   - GET /api/matches → { "matches": [Match] }, with the id "demo"
   - POST /api/dev/next-ball → { ball, match }; 409 with the SPEC error format and code "innings_over" once the innings has ended.
   The last one is temporary. Mark it in the code as "remove in feature 3, when the timer replaces it".
7. One page that works at 360 px wide:
   - Label "Simulated match", team names, score/wickets, overs, run rate
   - Latest ball: over.ball and its description
   - "Bowl next ball" button, disabled during a request and after the innings ends
   - Loading and error messages
   The browser only displays what the server returns. It never calculates the score.

DO NOT BUILD
Login, database, WebSocket, timer, second innings, predictions, chat, AI, replay or deployment. Leave commentary, commentarySource and result as null. Don't add placeholder screens or buttons for later features. If something seems missing, tell me instead of adding it.

TESTS
- The same seed gives the same innings; different seeds differ.
- Across 1,000 innings: never more than 120 legal balls or 10 wickets, no bowler over 4 overs or bowling two overs in a row, and the score equals the sum of runs.
- Wides and no-balls don't count as legal balls.
- Free hits work, including when carried over by a wide or no-ball.
- Strike changes correctly on odd runs and at the end of an over.
- 75 legal balls shows "12.3"; 78 shows "13.0".
- The API returns 409 after the innings ends, and the seed is in no response.

FINISH
- Make these work on my operating system: npm install, npm test, npm run build, npm start.
- Run all four, open the page and click the button at least 10 times. Fix what fails.
- Add the working setup commands to README.md and set M2 to "In progress", not "Done".
- If AI_LOG.md exists, add this prompt and a short summary of your response.
- Don't commit or push. I'll review it first.
- Tell me what you built, the actual test output, anything that doesn't work, and how to check it myself.
````

**Response (summary)**

Built the shared types, pure simulator, two fictional squads, in-memory match, three API routes and one page. All 33 tests passed, and `npm install`, `npm test`, `npm run build` and `npm start` worked on Windows 11. In the browser at 360 px, 12 clicks and then a full innings showed what the server returned. Browser testing found one fault, now fixed: when another tab ended the innings, the page repeated "The innings is over" and showed an outdated latest ball.

Reported for review: the latest ball is lost on refresh, because no endpoint in this feature returns past balls; the latest ball reads 5.3 while the overs read 4.3, because SPEC numbers overs from 1; `Match` has no field saying the innings is over, so the page checks for 10 wickets or 120 legal balls; a wide or no-ball is always one run and doesn't change the strike; player profiles, the toss and calibrated probabilities are not built. Nothing was committed.

## 23 Dec 2026, over display fix

**Prompt** (with a screenshot showing Overs 5.1 and Latest ball 6.1)

````text
In this over and latest ball should both be same as over and no 5.6 instead 6.0Fix the over display so the current over and latest ball always stay consistent. When the sixth legal ball is completed, display the over as `6.0` instead of `5.6`. The latest-ball label should also reflect the correct completed over, rather than showing a different over number. Ensure this follows standard cricket notation, where six legal deliveries complete an over.
````

**Response (summary)**

The latest-ball label now uses the same overs text as the score, so both read 5.5, then 6.0, then 6.1. All 36 tests passed, and the two matched on all 113 balls of an innings played in the browser. A wide or no-ball keeps the previous number, because it isn't a legal ball. The API's `over` and `ball` fields still follow SPEC 3.4 and count overs from 1. Nothing was committed.

## 23 Dec 2026, persistent match flow: stopped before building

**Prompt**

````text
Read SPEC.md sections 3.3, 3.4, 3.7, 3.9, 4 and 5, then inspect the existing code. SPEC.md is the source of truth.

Build only the complete persistent cricket match flow: clicking **Bowl next ball** must save a delivery in local PostgreSQL, progress through two legal T20 innings, calculate the result, automatically start the next match and recover correctly after server restarts.

Use only the three specified database tables: matches, match_cycles and balls. Implement four fictional squads, random match selection and seeds, correct extras, wickets, free hits, chase targets and match results. All ball writes must go through one atomic, concurrency-safe transaction with continuous sequence numbers.

Use DATABASE_URL and TEST_DATABASE_URL. Stop if either is missing or unsafe. Never create a cloud database or expose random seeds.

Implement the specified API endpoints, scoreboard updates and temporary `npm run bowl -- 130` testing command. Do not build WebSockets, authentication, predictions, chat, AI, replay or deployment.

Run real PostgreSQL tests, verify recovery, concurrency and full-match simulation, measure storage using pg_total_relation_size, and update README. Do not modify SPEC.md, commit or push. Report actual test results, storage measurements, limitations and manual verification steps. Mark M2 as In Progress.
````

**Response (summary)**

Stopped before writing any code, because `DATABASE_URL` and `TEST_DATABASE_URL` are both missing and the prompt says to stop in that case. PostgreSQL also isn't installed on this PC: there is no service, program folder or listener on port 5432. Nothing was built, tested or measured, and only this log changed. M2 already reads "In progress" in the README. The reply gave the steps to install PostgreSQL 17 locally, create `krikbuzz_dev` and `krikbuzz_test`, and put both URLs in a git-ignored `.env` file. It also noted that `POST .../simulate` needs an admin login, so it would be left out of this feature.

## 24 Dec 2026, feature 2: persistent match flow

**Prompt**

````text
ready, .env is in place
````

**Response (summary)**

Built the flow from the previous prompt: every ball is saved in local PostgreSQL in one locked transaction, matches run through two innings to a result, and the next match starts in the same step. Added two squads (four in total), random teams, venue, toss and secret seed, `GET /api/matches/:id/balls`, a scoreboard with innings, target and result, and `npm run bowl -- 130`.

All 96 tests passed against PostgreSQL 17.12, including 1,000 simulated matches, a restart before every ball of a match, four servers bowling at once, and a forced failure at a match's last ball. Separately, the real server was force-killed 12 times under load: 1,485 balls were stored with no gap, and none that had been confirmed was lost. In the browser at 360 px, 347 clicks crossed two match endings without an error.

Testing found one fault, now fixed: losing a database connection during a transaction would have stopped the server. Storage was 200 bytes per ball without commentary, and 274 with a 100-character line after compacting (472 straight after one bulk update).

Reported for review: the page doesn't update by itself; probabilities are placeholders and ignore profiles and required run rate; the final score isn't shown after a match ends; `simulate`, `sandbox`, and compression and rate limits for the full history are not built. Yesterday's in-memory server was still running on port 3000 and was left alone. Nothing was committed, and SPEC.md was not changed.
