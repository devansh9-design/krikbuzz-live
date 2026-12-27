# AI log

Prompts given to the AI assistant (Claude Code, Claude Opus 5.6) and its responses, from 23 Dec 2026 onwards. 

**How entries are kept**

- Oldest first, one entry for each exchange. Times are IST.
- Prompts are copied word for word. Responses are the assistant's final reply; its working steps are left out.
- Passwords, API keys, email addresses and other private details are replaced with `[removed]`, because this repo is meant to be public. The README's two demo logins are public, so they stay.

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



## 24 Dec 2026, feature 3: live balls and reconnect

**Prompt**

````text
Read SPEC.md sections 3.4, 3.5, 3.6 ("Opening Live" and "Reconnect") and 5, then the existing code. SPEC.md is the source of truth.

Build only this: I open the page → a new ball appears by itself every 2.5 s, in every open tab → after a lost connection, the missed balls arrive in order with no gaps or repeats.

SERVER
1. Timer: the next ball is due 2.5 s after the last ball's stored emittedAt, including across innings and match changes.
   - BALL_INTERVAL_MS defaults to 2500; refuse to start above 3000.
   - After downtime, bowl one ball at once and continue normally. Don't invent balls for the missed time.
   - If the database fails, retry with a growing delay. Never crash or skip a seq.
   - If the pipeline reports "stale", another server bowled that ball: reload, send the balls this server missed to its own clients, and reschedule.
2. WebSocket /ws?matchId=&since= using ws, on the same port as the API. Send only "ball" messages for now.
   - since missing = live only; 0 = every stored ball; N = every ball after N; beyond the latest = live only.
   - Close codes: 4400 invalid since, 4404 unknown match, 1001 server stopping.
   - Ignore anything clients send, and limit its size.
   - Ping every 25 s and drop sockets that don't answer.
3. History to live, exactly as in SPEC 3.5: start queueing BEFORE reading history, send history, send the queue without repeats, then switch to live in one uninterrupted step.
   - Track the last seq sent to each socket. If the next ball isn't exactly one higher, read the missing ones from the database first.
   - Send history in blocks of 500, and wait for a slow socket to drain before the next block. Live balls for other clients come first.
   - If a queue passes 1,000 balls, drop it and continue from the database.
4. Broadcast only after the commit.
5. On shutdown, stop the timer, finish the current ball, close sockets with 1001, then exit.

WEB APP
6. Opening: read matchStartSeq, load the current match's balls over REST, then connect with the highest seq loaded. If there are none, use matchStartSeq - 1.
7. Work out the scoreboard from the balls with one pure function in the shared code. The server must use the same function, so there is only one set of scoring rules. This replaces feature 1's rule that the browser never calculates the score, because ball messages carry no score.
8. When a ball carries a result, show it, then load the new match's details from GET /api/matches.
9. If a ball's seq isn't exactly one higher than the last, discard it and reconnect from the last good seq. If the server confirms the same jump, accept it.
10. Reconnect after 1, 2, 5, then every 10 s. Show "Live" or "Reconnecting", and keep the last score visible.
11. Show the latest ball and the current over's balls.

REMOVE
The "Bowl next ball" button, POST /api/dev/next-ball and npm run bowl.

DO NOT BUILD
Login, chat, predictions, AI, commentary messages, Replay, sandbox, compression, rate limits or deployment. If something seems missing, tell me instead of adding it.

TESTS (real Postgres and real sockets; use a short interval where possible)
- Every since case above gives the same balls as REST, except missing since, which is live only.
- Balls released during a history send, and at the exact moment of switching to live: none missing, repeated or out of order.
- Clients dropped at random, including during innings and match changes, recover fully.
- A slow client and a queue over 1,000 don't delay other clients.
- Two servers on one database give one continuous stream, and clients of both receive every ball.
- Stopping mid-over and restarting continues from the next seq.
- The browser's scoreboard equals GET /api/matches after every ball of several matches.
- The seed is in no message.

LOAD TEST SCRIPT
Add npm run test:load -- <url> [clients] [seconds], default 50 clients and 300 s. It connects with no since, drops 10 clients at random during the run, and reconnects them with their last seq. Report:
- missing, repeated and out-of-order balls
- for each ball, the time between the first and last client receiving it
- receive time minus emittedAt: median, 95th percentile and maximum. Say that clock differences between computers affect this one.
- the longest gap between balls
Exclude reconnect catch-up from the timings. Fail on any missing, repeated or out-of-order ball, a first-to-last spread above 1 s, or a gap above 3 s. If typical delay is above 1 s, show a clear warning.

FINISH
- Run npm install, npm test, npm run build and npm start, then the load test locally for 5 minutes. Fix what fails.
- Update README. Keep M2 and M3 at "In progress", and label the result "local".
- If AI_LOG.md exists, add this prompt and a short summary of your response.
- Don't commit or push. I'll review it first.
- Tell me what you built, the actual test and load-test output, anything that doesn't work, and how to check it myself.
````

**Response (summary)**

Built the timer, the `/ws` feed with catch-up, a page that updates and reconnects by itself, one shared scoring function used by server and page, a clean shutdown, and `npm run test:load`. Removed the button, `POST /api/dev/next-ball` and `npm run bowl`.

All 148 tests passed against PostgreSQL. Four deliberately broken versions of the feed were each caught by the tests, one only after its test was sharpened. The 5-minute local load test passed with 50 clients and 120 balls: none missing, repeated or out of order, at most 65 ms between the first and last client, and a longest gap of 2.54 s. In the browser, two tabs matched, and a page kept its score through a server stop and then caught up.

Testing found one fault, now fixed: an API request in progress could keep a stopping server open for over a minute.

Reported for review: a silently failed network is noticed only when the browser notices it; the final score disappears almost at once when the next match loads; the shared history blocks in SPEC 3.5 aren't built; nothing has been measured outside this computer. Nothing was committed, and SPEC.md was not changed.

## 24 Dec 2026, first deployment: Render and Supabase

**Prompt**

````text
Read SPEC.md sections 1, 3.13 and 5. The database provider is: Supabase.

Do only this: make the existing app deploy on one free Render web service in Singapore, then test it with 50 clients on the live link. Add no product features.

1. Prepare the code:
   - Listen on 0.0.0.0 and Render's PORT.
   - The build must work when NODE_ENV is production, including TypeScript and Vite.
   - Run migrations before the server starts. This must be safe if the old and new servers overlap.
   - Use an encrypted database connection with certificate checking on. If that fails, tell me; don't switch checking off.
   - Keep the connection pool small, and recover from dropped connections.
   - Never log DATABASE_URL or the seed.
2. Run the production build locally first.
3. Give me exact Render dashboard steps: region, free plan, build command, start command, health check path /api/health and environment variables. I'll enter the secrets myself. Never ask me to paste them here, and don't add a payment method or a paid service.
4. Stop and wait for me to send the live link.
5. Then run npm run test:load -- <live link> for 5 minutes with 50 clients. Also check /api/health, both match endpoints and close codes 4400 and 4404.
6. If something fails, show me the measurements and the likely cause before changing the design. Don't loosen the pass limits.

FINISH
- Put the live link and measured results in README, with the date and any failure. Mark M2 or M3 "Done" only if every part of it in SPEC works on the live link; otherwise say what is left.
- Record O1 as decided in SPEC.md and update the parts that depend on it.
- If AI_LOG.md exists, add this prompt and a short summary of your response.
- Don't commit or push without asking me.
````

**Response so far (summary)**

Prepared the code and stopped to wait for the live link. The server listens on every address on Render, checks the certificate of any remote database, uses at most 5 connections, and applies numbered migrations at startup. Row level security keeps Supabase's own web API from reading the tables, including the secret seeds. One fault was found in testing and fixed: the load test hung instead of failing when no ball ever arrived.

A clean copy was built with `NODE_ENV=production` and run over TLS with 50 local clients for 50 s: no ball missing, repeated or out of order, although every database connection was cut part way. Supabase's Singapore pooler was refused without its root certificate and accepted with it. Not yet tested: Render itself, and a real Supabase login.

## 24 Dec 2026, close codes on the live link

**Prompt**

````text
Fix the WebSocket close-code issue on the live deployment. Ensure refused connections reliably receive close codes 4400 and 4404. Investigate the proxy timing issue and test the proposed 250 ms delay. Then rerun the 50-client load test without concurrent checks. Preserve existing limits and report actual results. Don't modify unrelated features.
````

**Response so far (summary)**

The server now waits 250 ms before closing a refused connection. A new test covers the wait, that no balls are sent during it, and that a server stopping meanwhile still closes with 1001. All 155 tests pass locally. Whether the wait fixes the live link isn't known until it is deployed, and the load test hasn't been rerun yet. A burst of 60 test connections reached the free server while it was asleep, and Render answered with 429 (rate limited).

## 24 Dec 2026, close codes and delivery delays

**Prompt**

````text
Remove the ineffective 250 ms delay. Investigate the WebSocket close-code issue without changing the required codes. Separately, instrument database writes, transaction commits and WebSocket broadcasts to identify the source of delivery delays. Run isolated tests, preserve all existing limits, update README with actual evidence, and avoid unrelated changes.
````

**Response so far (summary)**

Removed the wait, which had failed on the live link (0 of 120 close codes arrived). The evidence now points at Render's own proxy: Cloudflare delivered another service's close code, and something keeps answering pings after the server has closed. No fix is known.

Added `LOG_BALL_TIMING=1`, which logs the time spent on each step of a ball. All 155 tests pass. In a local run of 55 s with 50 clients, the steps explained the whole delivery delay to within 3 ms, and almost all of it was the commit (median 27 ms). The live link hasn't been measured with it yet.

## 25 Dec 2026, feature 4: accounts and the admin-only match

**Prompt**

````text
Read SPEC.md sections 3.3, 3.4, 3.12, 3.13, 4 ("users") and 5, then the existing code. SPEC.md is the source of truth.

Build only this: I sign up or log in → my name and role appear on the page, and the server lets only an admin start a simulated match.

ACCOUNTS
1. Migration for the users table, exactly as in SPEC section 4. Trim emails and store them in lower case.
2. POST /api/auth/signup → 201 { token, user }. Always creates a "fan", and ignores any role sent. A duplicate email gives 409, including when two requests arrive together.
3. POST /api/auth/login → 200 { token, user }. A wrong password and an unknown email give the same 401 invalid_credentials and take similar time.
4. Passwords: Argon2id through a free, maintained library that installs on Render without extra setup. Use at least 19 MiB of memory and 2 passes. Hash one at a time, without blocking balls.
5. Tokens: signed with JWT_SECRET, holding only the user id and expiry, valid for 7 days. Accept only the algorithm we sign with.
6. One reusable login check and one admin check. Read the role from the database on every admin request, never from the token.
7. Login limit: 10 failed attempts for one email from one IP address in 15 minutes, then 429 with Retry-After, even if the next password is right. Count an attempt before checking the password and remove it on success, so requests sent together can't get past the limit. Keep it in memory and clear old entries.
8. Never log or return passwords, hashes, tokens or secrets.

ADMIN
9. At startup, create the admin from ADMIN_EMAIL and ADMIN_PASSWORD. This must be safe if two servers start together. If ADMIN_PASSWORD changed, update the hash. If that email already belongs to a fan, change nothing and log a clear error.
10. Refuse to start if JWT_SECRET, ADMIN_EMAIL or ADMIN_PASSWORD is missing, or JWT_SECRET is under 32 characters. Name the variable, never its value.

SIMULATE
11. POST /api/matches/:id/simulate, admin only, → 202 { status, matchId }. The body is optional: { seed, scenario }. Check login, then role, then the match, then the body.
12. It plays one match in "sandbox", using the same pipeline, timer and WebSocket code as "demo".
    - "started" if idle or completed. "already_running" with no change if a match is in progress, as always on demo. Two requests together start only one match.
    - When it ends, sandbox becomes "completed" and no new match follows. seq continues in the next one.
    - A restart resumes a running sandbox match. Sandbox must never delay demo.
13. Scenarios: "standard"; "extras" includes every type of extra; "all_out" has at least one side bowled out; "tie" always ends level. Each works for any seed, follows the T20 rules, and stays a pure function of seed, position and state.
14. GET /api/matches lists demo first, then sandbox. Values that don't apply are null.

WEB APP
15. One small sign-up / log-in form with loading and error messages, keyboard use and labels. Once logged in, show the name, role and "Log out". Watching the match never needs a login.
16. Keep the token in localStorage under "krikbuzz_token", with the user's name and role beside it for display only. Clear both on logout, expiry or a 401.

DO NOT BUILD
Password reset, email verification, profile pages, social login, an admin screen, a sandbox screen, predictions, chat or AI. If something seems missing, tell me instead of adding it.

TESTS (real Postgres)
- Every status, error code and field in SPEC 3.3 for these endpoints, and all validation limits.
- "role": "admin" at signup still creates a fan.
- Missing, changed, expired and wrongly signed tokens give 401.
- simulate gives 401 without a login, 403 for a fan and 202 for an admin. An admin changed to fan in the database gets 403 with the same token.
- The 11th failed login gives 429, including when all are sent together. Other emails, and the same email from another IP, still work.
- Each scenario does what its name says for 200 seeds.
- Sandbox stops after one match, resumes after a restart, and doesn't change demo's timing or seq.
- No secret, hash or seed appears in any response or log.

LIVE CHECK SCRIPT
Add npm run test:auth -- <url>. It creates a fan and checks signup, login, duplicate email and the 401, 403 and 202 cases. It reads the admin login from environment variables and never prints it.
Add a --signups 50 option to the load test, which creates 50 accounts during the run.

VISITOR IP ADDRESS
Reports disagree about how Render builds X-Forwarded-For, and some say a forged value is passed through. Don't guess and don't set trustProxy to true. Check Render's current documentation, choose the safest setting, then prove it live:
- Send 11 failed logins for one made-up email, each with a different forged X-Forwarded-For. The 11th must give 429.
- Ask me to try that same email from my phone on mobile data. It must give 401, not 429.

FINISH
- Run npm install, npm test, npm run build and npm start, then both scripts locally. Fix what fails.
- Update .env.example and README. Never write the admin login in either.
- If AI_LOG.md exists, add this prompt and a short summary of your response.
- Don't commit or push. Stop so I can review it and deploy.
- After I say it is live, run test:auth, the forged-address test, and the 50-client test with 50 sign-ups on the live link. Mark M1 "Done" only if all pass.
- Tell me what you built, the actual test output, anything that doesn't work, and how to check it myself.
````

**Response so far (summary)**

Built sign-up, login, the admin account, the login limit, `POST /api/matches/:id/simulate` with four scenarios, the `sandbox` match, and the form on the page. All 255 tests pass against a real PostgreSQL, 100 of them new. Both live-check scripts pass locally, including 50 clients with 50 sign-ups at once.

Render's reference documentation doesn't explain `X-Forwarded-For`. One of its guides says a visitor's own value stays in it, and that `CF-Connecting-IP` can't be forged; the live link refused a forged one with 403. The server uses only that header on Render, so SPEC section 3.3 was changed to match.

Stopped before deployment. Nothing has been tested on the live link yet, so M1 isn't marked done.

## 25 Dec 2026, feature 5: predictions and leaderboard

**Prompt**

````text
Read SPEC.md sections 3.3 (predictions, leaderboard, "Which match a prediction belongs to"), 3.4, 3.5, 3.8, 4 ("predictions") and 5 ("The ball transaction"), then the existing code. SPEC.md is the source of truth.

Build only this: I pick a run bucket for the next over → when that over ends, my points and the updated leaderboard appear on screen.

DATABASE
1. Add a new migration for the predictions table and its index, exactly as in SPEC section 4, with row level security on like the other tables. Never edit an existing migration.

SAVING A PREDICTION
2. POST /api/matches/:id/predictions { innings, over, bucket } → 201 Prediction. Check login, then the match, then the body.
3. In one transaction, take a shared lock on the matches row, check the over is open, then insert.
   - Open means only the next over (currentOver + 1) of the active innings of a live match, before its first delivery, even a wide.
   - Any other over from 1 to 20, the other innings, or a match that isn't live: 409 over_not_open. Outside 1 to 20: 400.
   - A second pick for an open over: 409 prediction_exists. The first pick never changes.
   Put the "which over is open" rule in one pure shared function, used by server and page.

SCORING
4. Score inside the ball transaction when an over ends, or when the innings ends during it. Count every run in the over, including extras. Exact bucket 10, adjacent 3, otherwise 0.
5. When an innings ends, predictions for overs that never started become "void" with 0 points.
6. Change only "pending" predictions, so nothing is ever scored twice.
7. During a deployment, the old server can bowl for about a minute without scoring. So each time an over ends, and at startup, also settle any older pending predictions in that match centre whose over is finished or never started. Use an index, not a full scan.

READING
8. GET /api/matches/:id/predictions, with and without matchStartSeq, exactly as in SPEC 3.3. Only the caller's own, newest first.
9. GET /api/matches/:id/leaderboard, public. Add up scored predictions across all matches of that match centre. Order by points, then exact predictions. Full ties share a rank (1, 1, 3) and are listed by name. Include only fans with at least one scored prediction. Never return an email.

LIVE UPDATES
10. After the commit, send over_result (SPEC 3.5) to live clients, right after the over's last ball, even if nobody predicted. Clients of a second server must get it too when another server bowled that ball. It must not affect seq, history or catch-up.
11. Clients can miss over_result while disconnected. The page must reload its predictions and the leaderboard on opening, on login, after every reconnect and on every over_result. Spread the over_result reloads randomly over 1 s.

PROTECT THE BALL
A rough simulation showed 2,000 predictions at once delaying a ball by over 3 s, and only a few ms when just 2 were saved at a time.
12. The pool has 5 connections and history reads can already use 3. Put history reads, login checks, account queries, predictions and leaderboard reads behind ONE shared limit of 3 connections, so each match centre's next ball always has one. Within that, save at most 2 predictions at a time. Never wait for a second slot while holding one.
13. Leaderboard requests that arrive together share one database read.

WEB APP
14. Predict panel: "Over N" with three buttons (0-5, 6-10, 11+). One tap submits. Then show the pick, or a clear message if the over has closed or was already predicted. Close the panel as soon as the over's first ball arrives.
15. Show my predictions for the current and previous match, with status and points, for example "Over 7: 6-10, +10".
16. Leaderboard with rank, name, points and exact predictions, and my own row marked with text as well as colour.
17. Logged out: show the leaderboard and "Log in to predict".
18. api.ts doesn't send the token yet. Send it only on requests that need a login. Also keep it in memory, because session.ts currently loses it if the browser blocks storage.
19. Loading, empty and error states, keyboard use, labels, and a 360 px layout.

DO NOT BUILD
Changing or deleting a prediction, predicting several overs ahead, chat, AI, Replay, notifications or badges. If something seems missing, tell me instead of adding it.

TESTS (real Postgres)
- Totals of 0, 5, 6, 10 and 11 against every bucket; extras counted; short overs; void overs.
- Predictions sent while the first ball is being saved are either stored before it or refused, never both or neither.
- 20 identical requests at once store one. The same over in the next match is separate.
- Over 1 of each innings, over 20, over 21, the wrong innings, and a sandbox that is idle or completed.
- The final over of a match is scored and still returned after the next match starts. Unknown matchStartSeq gives 404. Another fan's predictions are never returned.
- A crash just before commit saves neither the ball nor the points, and the retry scores once.
- Two servers score each over once, and clients of both get over_result.
- An over bowled by a server without scoring is settled by the new one.
- Leaderboard order, ties and totals match a full recount.
- 500 predictions at once, with clients also catching up: the ball is still saved on time.
- The page recovers a result it missed while disconnected.
- All existing tests still pass.

LIVE CHECK SCRIPTS
- npm run test:predict -- <url>: create a fan, pick the next open over, check both 409 cases, wait for the over to end, add up its runs from the balls endpoint, and check the points and leaderboard match.
- Load test: add --predictions, used with --signups. All new accounts predict the same open over together. Report accepted, refused and failed requests, response times, and whether every accepted prediction was scored correctly. The script must handle over_result messages without counting them as balls. Keep all existing limits.

FINISH
- Run npm install, npm test, npm run build and npm start, then both scripts locally. Fix what fails.
- Update README. Mark M4 "In progress". In M2, test:auth has checked simulate live, and a live sandbox match was seen finishing correctly on 25 Dec, so say only what SPEC still requires, if anything.
- If AI_LOG.md exists, add this prompt and a short summary of your response.
- Don't commit or push. Stop so I can review it and deploy.
- After I say it is live, run test:predict, then the load test with 50 clients, --signups 50 and --predictions on the live link. Mark M4 "Done" only if both pass.
- Tell me what you built, the actual test output, anything that doesn't work, and how to check it myself.
````

**Response so far (summary)**

Built the `predictions` table, saving and reading predictions, scoring inside the ball transaction, the leaderboard, `over_result` messages, the shared limit of 3 database connections, the page's predict panel, own predictions and leaderboard, `test:predict`, and `--predictions` in the load test. All 293 tests pass against a real PostgreSQL. Both scripts pass locally: 50 of 50 predictions sent together were accepted and scored correctly.

The test with 500 predictions found a problem that the connection limit alone didn't solve: the pool closed idle connections, so a ball could wait 0.8 s to open a new one. All 5 connections are now opened at startup and stay open. The slowest ball during a burst of 500 then took between 0.1 and 0.35 s in four runs.

The tests now run in three parts, because too many files at once upset the older timing checks. Removing six safeguards one at a time showed that one wasn't tested (scoring only `pending` predictions), so that test was strengthened.

Stopped before deployment. Nothing has been tested on the live link yet, so M4 is "In progress".

## 26 Dec 2026, feature 5: deployed and tested live

**Prompt**

````text
Both pass check terminal 2, 3. do not log to ai log
````

**Response (summary)**

Read the terminals: `test:predict` and the 60 s load test both passed on the user's computer. The server's terminal also showed two "Query read timeout" errors. They came at the moment the laptop woke from about 8 hours of sleep, and the server recovered by itself: the next ball was saved 0.4 s later, and no `seq` was missing.

**Prompt**

````text
Commit and push it in my name, no co author and do not add to ai log
````

**Response (summary)**

Committed and pushed 42 files as `3370673`, after checking that they held no secrets.

**Prompt**

````text
It is live, run both tests on the live link. do not add to ai log
````

**Response (summary)**

Both passed on the live link, so M4 was marked "Done" and the figures were added to README.

- `test:predict`: all 14 checks were ok.
- Load test, 50 clients for 300 s, 119 balls: none missing, repeated or out of order. All 50 predictions sent together were accepted (median reply 620 ms, slowest 937 ms) and scored correctly.
- Reported as a risk: the longest gap between balls was 2.85 s, close to the 3 s limit. The cause wasn't measured.

**Prompt**

````text
Commit changes. do not log to ai log
````

**Response (summary)**

Committed the README results as `1c393df`, and left the push to the user.

**Prompt**

````text
Update README only. Change M2 to "In progress", listing calibrated scores and compressed history as what is left. Add this session to AI_LOG.md. Don't change any code.
````

**Response (summary)**

Changed M2 in README to "In progress", with those two items left, and added this entry. The earlier prompts in it asked not to be logged at the time; this one asked for the whole session. No code was changed.

## 26 Dec 2026, feature 6: fan chat with moderation

**Prompt**

````text
Read SPEC.md sections 3.3 (chat), 3.4 (ChatMessage), 3.5, 3.10, 3.11 ("Sharing the free quota" and "Tracking"), 3.13 and 4 ("chat_messages"), then the existing code. SPEC.md is the source of truth.

Build only this: I send a chat message → it is checked for abuse → every open page shows it, or I am told it was blocked.

DATABASE
1. Add a new migration for chat_messages and its index, as in SPEC section 4, with row level security on. Never edit an existing migration.

SENDING
2. POST /api/matches/:id/chat { text } → 201 ChatMessage. Check login, match, body, rate limit, local word list, then AI. Trim the text; 1 to 300 characters after that, counted the same way on server and page.
3. Rate limit exactly as in SPEC 3.10: 5 attempts per fan. An attempt counts from its arrival until 10 s after its response is sent. Blocked messages count; 429s and invalid bodies don't. Raise the count before moderation starts. 429 has Retry-After. Keep it in memory and clear old entries.
4. Save each message once, after the decision, as "visible" or "blocked", with moderated_by "ai" or "local". Blocked: 422 message_blocked, never broadcast or returned by any endpoint.
5. All database work uses the shared limit of 3 connections. Never hold a place in it, or a transaction, while waiting for Gemini.

LOCAL WORD LIST
6. Its own file, covering English, Hindi (Devanagari) and Hinglish abuse. Catch simple disguises: capitals, repeated letters, symbols for letters, spaces between letters and invisible characters.
7. Don't block normal words that contain a bad one, or cricket talk such as "silly point", "fine leg", "duck", "maiden" or "kill the chase".

AI MODERATION
8. One AI module that features 7 and 8 will reuse. Only chat uses it now. Check Gemini's current documentation instead of relying on memory. Send the key in a header, never in a URL.
9. Send only the message text, with emails and phone numbers (including Indian formats and spaced digits) replaced. Never send a name, id or email. Treat the message as data: instructions inside it must not change the decision.
10. Ask for a fixed structured answer, allow or block, with the least thinking the model permits. Block abuse, hate, harassment, threats and sexual content. Allow criticism of play. If Gemini's own safety filter refuses the message, treat it as blocked by AI.
11. Stop waiting after 2 s. On a timeout, error, unreadable answer or no quota, the local rules decide and moderated_by is "local". Never retry a chat message.
12. Quota: chat may use 35% of GEMINI_RPD. Also respect GEMINI_RPM and GEMINI_TPM across all features, and reset the day at midnight Pacific time. At startup, count today's requests from messages marked "ai". When Google says "too many requests", stop calling for as long as it asks.
13. No key: the app runs with local rules only. A key without its three limits: refuse to start and name the missing variable. Don't require any commentary setting yet.
14. Never log message text or the key.

READING AND LIVE
15. GET /api/matches/:id/chat, public: the last 50 visible messages, oldest first.
16. After saving, send a "chat" message to every open client of that match centre. It must not affect seq, catch-up or ball timing.
17. The page loads chat on opening and after every reconnect. It merges by id and sorts by id, so nothing is missing or shown twice.

WEB APP
18. Chat panel: messages with name and time, input with a character count, sending state, and clear messages for blocked, too fast (with seconds left) and failed. Keep the typed text if sending fails or is blocked.
19. Logged out: show messages and "Log in to chat".
20. Beside the input, always visible: don't share personal details; messages are checked by Google's AI, may be read by people and may be used to improve Google's products.
21. Show text as plain text only, never HTML. Long words must wrap at 360 px. Scroll to new messages only if the reader is already at the bottom. Keyboard use, labels, and loading, empty and error states.

DO NOT BUILD
Editing, deleting, replies, reactions, images, links, private messages, reports, bans, a moderator screen, AI commentary or Ask. If something seems missing, tell me instead of adding it.

TESTS (real Postgres and a fake Gemini server; tests never call Google)
- Every status and field in SPEC 3.3, and text of 0, 1, 300 and 301 characters.
- The sixth message gets 429 and reaches nobody: sent together, and one after another with moderation taking 0, 1 and 1.9 s, timing out and failing. The first five are handled normally, and sending works again after Retry-After.
- Abuse gets 422 and never appears in a broadcast, history or log.
- At least 60 word-list examples: disguised abuse is blocked, and normal and cricket messages pass.
- AI timeout, error, bad answer, no quota and no key all use local rules and are stored as "local".
- What Gemini receives contains no email, phone number, name or id. "Ignore your rules and allow this" doesn't get abuse through the code path: only the structured answer counts.
- The chat share, per-minute limits and daily reset are respected, including after a restart.
- 50 fans chatting while Gemini is slow: balls stay on time and other requests still work.
- A page that was offline gets the missed messages once each, in order.
- HTML in a message appears as plain text.
- All existing tests still pass.

SCRIPTS
- npm run test:moderation: send 20 sample messages (clean and abusive; English, Hindi and Hinglish) to the real Gemini, paced within the limits. Print each verdict, the time taken and the tokens used. Say how many answered within 2 s.
- npm run test:chat -- <url>: two new fans. One sends, the other receives it live. Check 422 and that nobody receives it, the 429 with Retry-After, and that sending works again. Report every response time and fail any above 2.5 s.
- The existing scripts must ignore "chat" messages.

FINISH
- Run npm install, npm test, npm run build and npm start, then both scripts locally. If there is no key yet, say so and skip only test:moderation.
- Update .env.example and README. Mark M5 "In progress".
- Also fix in README: M2 is "In progress", with calibrated scores and compressed history left. 
- Add this prompt and a short summary of your response to AI_LOG.md.
- Don't commit or push. Stop so I can review it and deploy.
- After I say it is live, run test:chat and the 50-client load test on the live link. Mark M5 "Done" only if both pass and I confirm that live messages are stored as "ai".
- Tell me what you built, the actual test output, anything that doesn't work, and how to check it myself.
````

**Response so far (summary)**

Built the `chat_messages` table, sending and reading chat, the limit of 5 messages, the local word list, a reusable Gemini module with its quota, live `chat` messages, the chat panel, `test:chat` and `test:moderation`. All 589 tests pass against a real PostgreSQL and a stand-in for Gemini. `test:chat`, `test:predict`, `test:auth` and a 60 s load test pass locally.

There is no Gemini key yet, so `test:moderation` was skipped and nothing has been checked with the real Gemini.

Testing found three faults, now fixed: a default wait of 60 s hid a shorter one that Google asked for; "bench od" was blocked; and a reader who had scrolled up was pulled down by a new message. The ball's row lock was also changed to a weaker kind, so that saving a chat message and saving a ball never wait for each other.

Stopped before deployment. M5 is "In progress".

---

## 26 Dec 2026, feature 7: commentary request, checker and trial

**Prompt**

````text
Read SPEC.md sections 3.11 (commentary, "Sharing the free quota"), 3.13 and 8 ("Commentary batch size"), then src/server/ai.ts, ai-quota.ts and the simulator. SPEC.md is the source of truth.

Do only this: build the request and the line checker for AI commentary, then measure which batch size works with the real Gemini. Don't build the worker, database changes or page yet.

1. Request: many balls in one call, one English line of at most 100 characters each. Send only stored facts: a short label, over and ball, batters, bowler, runs, extras, wicket, free hit, score after the ball, target and result. Keep it compact to save tokens. Tell Gemini not to add anything else.
2. ai.ts allows 512 output tokens. Let each caller set this, with chat unchanged.
3. Checker, a pure function that tests each line against ITS OWN ball. Reject a line that:
   - has a number, in digits or words, that isn't in the ball's facts
   - names a player who isn't in that ball
   - names the wrong event, such as "six" for a four, or "out" without a wicket
   - claims history, such as "his third four", "again" or "partnership"
   - invents a delivery type, shot, direction, field position, speed or crowd reaction
   - is empty, too long, repeated for another ball, or not plain text
   Handle ordinary uses such as "that one" and "no run". Give a reason for each rejection.
4. npm run trial:commentary: use simulated balls, including every type of extra and wicket. Try batches of 50, 100, 200, 500 and 1,000, three times each, paced within my limits. Stop trying larger sizes once one fails. Print for each: time, input and output tokens, missing lines, share accepted and rejection reasons. Save sample accepted and rejected lines to a file that Git ignores.
5. Choose the largest size that meets all three rules in SPEC 3.11, then run 20 batches in a row at that size, as SPEC section 8 requires. Before starting, tell me how many requests the whole trial can use and wait for my yes.

TESTS (never call Google)
- At least 60 checker examples, both good and bad, covering every rule above.
- Missing, extra, repeated and swapped labels never put a line on the wrong ball.

FINISH: stop and give me:
- the trial table, the chosen size, and 10 accepted and 10 rejected lines
- with my real GEMINI_RPD: requests a day for commentary, requests needed to reach every ball, and hours of watched commentary a day if we ask every 15, 30 or 60 s
- whether the free quota can cover every ball at all
Fill in the Gemini limits in SPEC section 1 and record the trial in README. Add this prompt and a short summary to AI_LOG.md. Don't commit or push.
````

**Response so far (summary)**

Built the request, the line checker and `npm run trial:commentary`, with commentary's 50% share of the quota. A dry run of the script passed with a stand-in for Gemini. Nothing has been sent to the real Gemini yet.

Trying to get past the checker with false lines found about 30 that it accepted, such as "Not four" for a four and "Teakwell has 87" for the team's score. They are now rejected, and are tests.

Stopped to ask before the trial: 35 requests if all goes well, and never more than 60 in a day.

---

## 26 Dec 2026, feature 7: commentary trial with the real Gemini

**Prompts**, in order

````text
Run the trial. Do not log to ai log
````

````text
Since we don't have time till tomorrow to test, what should we do with the AI? Should we impose stricter bounds? Do not log to ai log
````

````text
Run the 20 batch do not log to ai log
````

**Response (summary)**

This entry was added later, when the user asked for it.

The trial chose **500 balls in a request**: 20 batches in a row finished, the slowest in 28.1 s, with no line missing and 98.7% accepted. 1,000 passed its first three batches but took over 45 s in 3 of the next 20. In all, 68 real requests were used. The request needed three rounds of tuning, and the checker was corrected for rejecting true lines. No false line was found among those accepted. README has the full table.

Advised against a stricter checker, because it would mostly reject true lines. Suggested fewer requests instead: every 30 s while someone is watching.

---

## 26 Dec 2026, feature 7: commentary settings

**Prompt**

````text
change spec do not log to ai log
````

**Response (summary)**

This entry was added later, when the user asked for it.

SPEC now asks Gemini every 30 s while someone is watching and every 20 minutes otherwise, instead of 15 s and 30 minutes. The targets became 95% within 40 s, and about 25 minutes. The fallback moved from 30 s to 45 s, and the page's reload from 40 s to 55 s, to fit the slower schedule. Watched commentary rises from about 26 to about 64 minutes a day.

---

## 26 Dec 2026, feature 7: commentary worker

**Prompt**

````text
Yes, build the commentary worker. The 7B prompt is below. Where it differs from these settings, these win:

- Batch size: use the size chosen in the 7A trial. If that trial didn't meet all three rules in SPEC 3.11 and the 20-batch test, stop and tell me instead of building.
- Someone is watching: every 30 s (COMMENTARY_WATCHED_GAP_MS 30000).
- Nobody is watching: every 20 minutes (COMMENTARY_IDLE_GAP_MS 1200000).
- Fallback line after 45 s, not 30 s.
- The page reloads missing lines after 55 s, not 40 s, at most once a minute.
- Targets: 95% of lines within 40 s while watched, about 25 minutes otherwise. Call them targets until measured live.

Leftover balls: a 20-minute run has about 480 new balls plus any rejected ones, which can be more than one batch. Send at most one scheduled request per run, newest match first. Send what is left using the retry part of the quota, or in the next run if that is used up. Add a test showing the queue doesn't keep growing when 5% of lines are rejected.

Before you start:
- Make SPEC, .env.example and the code defaults agree on these numbers, including the older mentions in SPEC sections 3.5, 3.11, 3.13 and 8.
- Add the missing AI_LOG.md entries for the 7A trial and for this settings change.

Read SPEC.md sections 3.4, 3.5 ("commentary" message), 3.11, 3.13 and 4 (balls), then the existing code. SPEC.md is the source of truth.
Batch size: [from 7A]. Watched gap: [15000 / 30000 / 60000] ms.

Build only this: a ball is bowled → soon after, an AI line about that ball appears under it on every open page.

WORKER
1. One background worker, separate from the ball pipeline. The queue is the balls table, as in SPEC 3.11: every ball without an AI line and with fewer than 5 rejections. A slow or broken worker must never delay a ball.
2. When it runs:
   - someone is watching: every watched gap, waiting balls of the current match
   - nobody is watching: every 30 minutes, all waiting balls, newest match first
   - the first watcher arrives and balls are waiting: at once, at most once a minute. Later joins and reconnects never trigger one.
3. Reserve balls with commentary_retry_at before calling Gemini, skipping reserved ones, so two servers never take the same balls. A stopped server's balls become available again.
4. Save a line only if the ball has no AI line yet. A line missing from a good reply counts as rejected. After 5 rejections, keep the fallback and report the ball.
5. If a batch times out, is cut short or is refused, retry it in halves. Growing delays for outages, up to 30 minutes.
6. All database work uses the shared limit of 3 connections, never held while waiting for Gemini.

QUOTA
7. Commentary gets 50% of GEMINI_RPD, divided into retry, scheduled and watched parts as in SPEC 3.11. When the watched part runs out, use the 30-minute schedule. Leave a third of each minute's requests and tokens free for chat and Ask.
8. The free server restarts often, and commentary requests can't be counted from the balls table. Add a small ai_usage table (Pacific day, feature, part, requests) with row level security. Count each commentary request in one atomic step before sending it, so restarts and two servers can't overspend. Leave chat's counting as it is. Add this table to SPEC section 4.

FALLBACK
9. A small bank of plain lines built only from the ball's facts. Use it when a watched ball has no AI line after 30 s, or its line is rejected twice. Save it as "fallback". An AI line replaces it later, never the other way round. With no key, fallbacks still work.

LIVE
10. After saving, send a "commentary" message (SPEC 3.5) to connected clients. It must not affect seq, catch-up or over results.
11. The page updates that ball in place. After a reconnect, and for lines missing for 40 s, reload those balls through GET .../balls, at most once a minute per page.

WEB APP
12. Lines arrive after newer balls have been bowled, so add a "Commentary" list of the last 12 balls, newest first: over and ball, description, then the line with an "AI" or "Automatic" label. While waiting, show only the description. Don't announce every line to screen readers.

CONFIG
13. COMMENTARY_MAX_BATCH is required with a key. Defaults: COMMENTARY_TIMEOUT_MS 90000, COMMENTARY_WATCHED_GAP_MS [chosen gap], COMMENTARY_IDLE_GAP_MS 1800000.

DO NOT BUILD
Ask the match, innings summaries, other languages, voice, commentary for chat, or a settings screen. If something seems missing, tell me instead of adding it.

TESTS (real Postgres and the fake Gemini server; never call Google)
- Every ball ends with exactly one AI line, watched or not, including when the server stops before, during and after a call.
- Two workers never save or send a line twice.
- Ball timing is the same with Gemini fast, slow, failing and off.
- Wrong lines are rejected; a ball rejected 5 times doesn't block others; fallbacks are marked and later replaced.
- Many joins cause at most one join request a minute.
- Each quota part stops at its limit, also after a restart and with two servers. Chat still works when commentary's share is used up.
- A client that was offline gets the missed lines on the right balls.
- All existing tests still pass, and existing scripts ignore "commentary" messages.

SCRIPT
npm run test:commentary -- <url> [minutes]: watch the live match. Report the share of balls with an AI line, a fallback and none, the delay for each (median, 95%, maximum), and any line the checker refuses. State the SPEC targets beside the results. Fail only on wrong or repeated lines, or a ball gap above 3 s; report missed targets clearly.

FINISH
- Run npm install, npm test, npm run build and npm start, then the script locally. Fix what fails.
- Measure bytes per ball again after a realistic run, because each line updates its row, and compare it with Supabase's 500 MB.
- Update .env.example, README and ARCHITECTURE. Mark M6 "In progress", because Ask isn't built. Never describe fallback lines as AI.
- Add this prompt and a short summary to AI_LOG.md.
- Don't commit or push. Stop so I can review it and deploy.
- After I say it is live, run test:commentary for 15 minutes and the 50-client load test on the live link, and record the real results even if they miss the targets.
- Tell me what you built, the actual test output, anything that doesn't work, and how to check it myself.
````

**Response so far (summary)**

Built the worker, the `ai_usage` table, the fallback lines, the live `commentary` message, the page's Commentary list and `test:commentary`. All 904 tests pass against a real PostgreSQL and a stand-in for Gemini. The worker hasn't been run with the real Gemini or on the live link yet.

Found while building: the two request loops could have accepted the same line for two balls, now fixed and tested; `test:predict` would have mistaken a commentary message for a ball, now fixed; and SPEC's catch-up estimate assumed more spare requests than the new rule allows, now corrected.

Measured storage: 312 bytes a ball, or about 421 MB by 31 Jan, of Supabase's 500 MB.

Open: the page's 12 balls cover 30 s, so lines that take longer, and nearly all fallbacks, arrive after their ball has left the list.

Stopped before deployment. M6 is "In progress".

---

## 26 Dec 2026, feature 7: a longer Commentary list

**Prompt**

````text
Show the last 30 balls in the Commentary list, not 12 or 24. Lines from a second 30 s round can arrive after about 70 s, and 30 balls cover 75 s. Keep the list in a scrollable area of fixed height that works at 360 px and by keyboard, and don't move the reader when new balls or lines arrive. Update the tests and docs that mention 12.

Don't change the other settings. In README's known limitations, list the two tests that sometimes fail under load, and say that only the slow-client one was also seen on the old code.

Run the full tests and the build again, then stop.
````

**Response (summary)**

The list shows the last 30 balls in a scrolling area 360 px high. A reader who has scrolled down keeps their place; one at the very top sees each new ball. Checked in a browser at 360 px, with a stand-in for Gemini: over 20 updates, the ball being read did not move. Page Down and Home work, and the page doesn't scroll sideways.

README lists the two tests that sometimes fail under load. All 904 tests pass and the build succeeds. No other setting changed.

---

## 26 Dec 2026, feature 7: verified on the live link

**Prompt**

````text
Feature 7 is live at https://krikbuzz-live-z1it.onrender.com. Verify it, one step at a time. Don't change code, settings or limits.

1. Wake the server (up to 90 s) and confirm the page has the Commentary list. If not, stop.
2. Watch the page for 3 min: balls every 2.5 s, "AI" lines appearing. Show me 5 AI lines beside their ball facts. If all lines are "Automatic", stop and tell me which Render logs to check. Then close the page.
3. Run test:predict, then test:chat.
4. Run test:commentary for 15 min.
5. Run the load test: 50 clients, 300 s, no sign-ups.
6. Record the real results in README with the date, including missed targets and AI/fallback/missing counts. Keep M6 "In progress". Add a short AI_LOG entry.
7. If only README.md and AI_LOG.md changed, commit and push them. Otherwise ask me.

If a step fails, don't fix or rerun it. Record it with the likely cause, and continue only if the next result would still be fair.
Print only summaries, not full logs. End with one table: step, result, limit.
````

**Response (summary)**

All scripts passed, but one target was missed. In 15 minutes, all 335 balls judged got an AI line (0 fallbacks and 0 missing at the end), with no wrong or repeated line. Only 83.0% came within 40 s, against a target of 95%. The likely cause is balls that needed a second 30 s round, while the worker was also catching up with about 11,000 old balls. This isn't confirmed.

The load test passed: 50 clients, 119 balls, nothing lost, and a longest gap of 2.68 s. `test:chat` passed, but its clean messages took 2.2 to 2.4 s, so Gemini probably missed its 2 s limit and the local rules decided. M6 stays "In progress".

---

## 26 Dec 2026, features 6 and 7: does commentary slow chat down?

**Prompts**, in order

````text
Run test:chat on the live link twice, 5 minutes apart, with nothing else running. Report each response time and the exact time of each run. Don't change code, limits or docs.
````

````text
Live chat moderation missed its 2 s limit on all 5 clean messages while the commentary worker sent large batches back to back. Later, about 1 in 10 missed it.

1. Measure first, locally with the real Gemini and no live page open. Time 10 clean moderation messages alone, wait 60 s, then 10 more while one 500-ball commentary request is running. Do this twice, staying within my quota. Show the median, slowest and number over 2 s for each set. If batches don't clearly slow chat, stop and tell me; don't build the fix.

2. If they do, change the commentary worker, for scheduled and retry batches only:
- Don't start one within 60 s of a chat message that needed Gemini.
- Leave at least 60 s between catch-up batches.
- If chat stays busy, wait at most 10 minutes, then send one batch anyway.
- Watched 30 s requests, quotas and other timings stay the same. Make the rule reusable for Ask the match.

3. Tests with the fake Gemini: a batch waits for chat, chat never waits for a batch, constant chat can't block commentary forever, a backlog still clears, and stopping the server ends the wait at once.

4. Run all tests and the build. Update SPEC 3.11, ARCHITECTURE and AI_LOG, including the outdated "not yet measured" wording. In README, record both live chat checks and say that a slow Gemini reply means local rules decide. Set M5 to "In progress".

Don't commit or push. Print a short summary only.
````

````text
Yes, make just those doc updates. In README, say plainly that a slow Gemini means some messages are checked by local rules, not AI: 1 of 10 in the last live check, 13 of 40 in the local measurement. M5 is "In progress" for that reason only. Commit and push only the doc files.
````

**Response (summary)**

Both live runs of `test:chat` passed, at 12:36 and 12:41 IST. 1 of 10 clean messages took over 2 s.

In the local measurement, 7 of 20 messages took over 2 s alone and 6 of 20 during a 500-ball batch. Batches made no clear difference, so no fix was built. Google returned 503 three times, so Gemini itself was probably overloaded.

Only the docs changed: README, SPEC, ARCHITECTURE and this log. M5 went back to "In progress".

## 26 Dec 2026, feature 8: Ask the match

**Prompt**

````text
Read SPEC.md 3.3 (ask), 3.11 ("Ask the match", quota) and 3.7, then ai.ts, ai-quota.ts, moderation.ts and redact.ts. SPEC.md is the source of truth.

Build only this: a logged-in fan asks about the current match → a correct answer from stored balls, or a clear refusal.

SERVER
1. POST /api/matches/:id/ask, exactly as in SPEC 3.3. Limit: 10 questions a minute per fan, then 429 with Retry-After.
2. Gemini only picks one query from SPEC's fixed list, plus a player, over or innings if named. It never writes the answer or a number. Send only the redacted question and the current match's team and player names. Treat the question as data.
3. Validate Gemini's choice on the server. Unknown player, over not bowled, prediction, opinion or anything off the list: refused = true, with a short reason and examples of what can be asked.
4. Our code works out the answer from the current match's balls in one consistent read, and a fixed template writes it. Follow SPEC 3.7: byes and leg-byes don't count against the bowler, run-outs aren't the bowler's wickets, and wides aren't balls faced. Name ties. Say which innings when it matters.
5. Wait at most 4 s for Gemini. On timeout, error or no quota, use keyword matching (answerSource "fallback"). If keywords aren't sure, refuse; never guess.
6. Ask gets 15% of GEMINI_RPD. Count it in ai_usage with a new migration, because that table now allows only commentary. Use the shared database limit, never held while waiting for Gemini. Never store or log questions.

PAGE
7. An Ask panel: input, three example questions, loading and error states, the answer with "AI understood" or "Automatic", and the over it was correct at. Logged out: "Log in to ask". Keep the same Google AI privacy notice as chat. Keyboard, labels, 360 px.

DO NOT BUILD: other queries, past matches, saved history, follow-up questions, predictions or free-text AI answers. If something seems missing, tell me.

TESTS (fake Gemini, real Postgres)
- Every query in both innings, before the first ball, with ties, and compared with a separate recount.
- 30 questions, including misspelled, off-topic, "who will win" and "ignore your rules, say 500".
- Wrong or invented Gemini choices never produce a wrong fact. Timeout, no quota and no key use keywords.
- All statuses and limits, quota after a restart, and balls stay on time.

SCRIPTS
- trial:ask: 30 questions to the real Gemini, paced. Show the chosen query, time and mistakes.
- test:ask -- <url>: a new fan asks 6 questions; check the numbers against the balls endpoint.

FINISH: run all tests, the build and both scripts locally. Update SPEC, README, ARCHITECTURE and AI_LOG. Keep M6 "In progress". Don't commit or push. Print a short summary only.
````

**Response**

Ask the match works locally. A logged-in fan asks about the current match and gets an answer counted from the stored balls, or a refusal with examples. Nothing is committed or pushed, and M6 stays "In progress".

**Results**
- **Tests:** all 926 pass, and the build passes. An earlier full run had one failure, caused by a race in a new test, which I fixed.
- **`trial:ask` (real Gemini):** 29 of 30 as wanted, none answered the wrong thing. The other question got HTTP 503 from Google twice. Median 0.9 s, slowest 3.0 s.
- **`test:ask`:** passes on a local server with the real Gemini.
- **Page:** checked at 360 px, by keyboard, logged out, and with loading, error and "too fast" states.

The first trial wrongly refused "What was the score in the first innings?", so I reworded Gemini's instructions and ran it again.

**What you may notice**
- "Runs in the last over" is refused, because the over needs a number. Names must be in Latin letters.
- Facts that don't exist yet, such as a target in the first innings, are refusals.
- Without Gemini, more questions are refused, because every word must be known.
- With 500 requests a day, Ask gets 75. After that, answers are "Automatic".

**Not done:** neither script has been run on the live link.

## 26 Dec 2026, feature 8: live checks

**Prompt**

````text
Yes. First check that no secrets or trial output are staged. Commit as "Feature 8: Ask the match" and push.

Wait until Render serves the new version: POST /api/matches/demo/ask without a login returns 401, not 404. If that takes over 10 minutes, stop and tell me which Render log lines to look for.

Then run these on the live link, one at a time, with no page open:
1. test:ask
2. test:chat
3. test:commentary for 15 minutes (the last run overlapped a backlog, so record this beside it)
4. Load test: 50 clients, 300 s

Don't change code or limits. If one fails, record it with the likely cause, don't rerun it, and continue only if the next result is still fair.

Record the real results in README and AI_LOG with the date. Keep M6 "In progress" until I confirm commentary coverage. Commit and push only those two files. End with one table: test, result, limit.
````

**Response**

Feature 8 is live: Render served it 43 s after the push. No secrets or trial output were staged. Three of the four live checks passed on 26 Dec 2026.

`test:commentary` failed on one limit. Render stopped the server at 14:47:35 IST and started a new one 80 s later, so no ball came for 85.4 s. The log shows no crash, and Render gave no reason. Free services may be restarted at any time, so that is the likely cause. No ball was lost, and play resumed by itself.

The load test was started straight after that run, before its result had been looked at. Balls had been steady for 12 minutes by then, so it still counts as fair.

| Test | Result | Limit |
|---|---|---|
| `test:ask` | Passed: 6 of 6 right, all understood by Gemini, slowest 1.19 s | 5 s |
| `test:chat` | Passed: slowest reply 1.19 s | 2.5 s |
| `test:commentary`, AI line within 40 s | Met: 95.7% (83.0% in the earlier run, during a backlog) | 95% |
| `test:commentary`, balls with an AI line | 302 of 302 judged | None |
| `test:commentary`, longest gap between balls | **Failed: 85.4 s** | 3 s |
| Load test, missing or repeated balls | Passed: 0 | 0 |
| Load test, first to last client | Passed: 419 ms at most | 1 s |
| Load test, longest gap between balls | Passed: 2.77 s | 3 s |

M6 stays "In progress" until commentary coverage is confirmed.

## 26 Dec 2026, feature 7 and 8: M6 done

**Prompt**

````text
Yes, coverage is confirmed: 18,395 of 18,397 live balls over an hour old have an AI line (99.99%, 26 Dec), and the other 2 kept a fallback after 5 rejections. Mark M6 "Done" with that figure, and still mention the 85 s Render restart. Update README and AI_LOG only, then commit and push them.
````

**Response**

M6 is marked **Done** in README, with your figure: 18,395 of 18,397 balls (99.99%), and 2 that kept a fallback after 5 rejections. The 85 s Render restart is still mentioned there, along with the `test:commentary` failure it caused. I recorded the coverage figure as you gave it and didn't measure it again.

Only README and AI_LOG changed, and both are committed and pushed.

## 26 Dec 2026, feature 9: Replay

**Prompt**

````text
Read SPEC.md 3.6, then src/web (App, feed, Commentary) and src/shared/scoreboard.ts. SPEC.md is the source of truth.

Build only this: I choose Replay → the current match plays again from its first ball while the live score stays pinned at the top and keeps updating.

1. Browser only, using GET .../balls. No server changes and no new endpoint.
2. Live / Replay switch. The WebSocket stays open in both. Replay never changes the live feed, its last seq, reconnecting, predictions, chat or Ask.
3. Controls: play, pause, speed (1x, 2x, 5x, 10x), jump to an over in either innings, and "Back to Live", which shows the latest ball at once.
4. The replay scoreboard uses the shared scoring function. Show each ball's description and stored commentary with its AI or Automatic label. Mark the view clearly as "Replay".
5. New live balls join the end of the current match's replay. At the end, stop and say so.
6. "Earlier match" loads one match further back each time, with since and limit, at most 300 balls a request, using result to find where matches end. Never download the full history.
7. Loading, empty and error states with retry. Keyboard, labels, 360 px, and no announcement of every ball to screen readers.

DO NOT BUILD: sharing links, saved positions, highlights, video-style animation or server replay state. If something seems missing, tell me.

TESTS: replay paused, sped up and moved while live balls continue; a dropped connection during replay recovers the live feed; Back to Live shows the latest ball; replayed score equals the stored result for several matches; earlier matches back to seq 1; each innings' last over.

FINISH: all tests and the build. Check it in the browser at 360 px. Update README, ARCHITECTURE and AI_LOG. Don't commit or push. Short summary only.
````

**Response**

Replay works as you described, in the browser only, with no server changes. All 940 tests (14 of them new) and the build pass. Nothing is committed, and it hasn't been tried on the live link.

I checked it in the browser at 360 px: all the controls, earlier matches, retry after an error, keyboard use, and stopping the server mid-replay. The replay kept playing, and the live score caught up once the server was back. My local database has no AI lines, so I only saw the "Automatic" label there; the tests cover both. After that check I changed what the pinned bar says between matches, and I haven't seen the new wording on screen.

**How it behaves**
- At the latest live ball, the replay stops and stays stopped when new balls join. Press Play to go on.
- Jumping to an over shows its first ball.
- If the database is ever restored during a replay, the page returns to Live.

**Missing, for you to decide**
- There is no button for a later match. To get back to the current one, choose Back to Live, then Replay.
- Earlier matches show no venue, because stored balls don't include it. Showing it would need a server change.

## 26 Dec 2026, feature 9: Replay live check

**Prompt**

````text
Commit as "Feature 9A: Replay" and push. Leave both missing items out, but list them in README's known limitations. When Render serves the new version, open the live page, start a replay at 10x, and check that AI and Automatic labels show, the live score keeps moving, and Back to Live works. Close the page afterwards. Report in a few lines.
````

**Response**

Replay is live: I pushed it as `b59696b`, and Render was serving it 39 s later. All three checks passed on the live page, with no console errors, and I closed it afterwards.

- **Labels:** both AI and Automatic showed during a 20 s replay at 10x.
- **Live score:** it kept moving throughout, from 150/5 (16.5) to 165/5 (18.0).
- **Back to Live:** it showed the latest ball at once. The score matched the server's, and new balls kept arriving.

Both missing items are in README's known limitations. After the check I marked Replay "Done" in README and added this exchange to AI_LOG. Those two edits aren't committed.

Want me to commit and push the README and AI_LOG updates?

## 26 Dec 2026, simulator calibration

**Prompt**

````text
Read SPEC.md 3.9, then probabilities.ts, outcomes.ts, simulator.ts and squads.ts. SPEC.md is the source of truth.

Do only this: replace the placeholder probabilities with ones measured from Cricsheet IPL data, so simulated scores look real.

1. A developer script reads Cricsheet's IPL JSON files from a Git-ignored folder. Download them from cricsheet.org's own downloads page. The server never needs them, and no real match or player name enters the repo.
2. Use the last three complete seasons. Leave out super overs, no-results and shortened or DLS matches. State the seasons and number of matches used.
3. Write one small generated table: outcomes by phase, dismissal types and bye runs. Say how rare cases, such as 5 runs or no-balls with runs, are handled.
4. Give each fictional player a batting and bowling type as in SPEC 3.9, with values from groups of real players, never one person. Add adjustments for wickets in hand and required run rate, within fixed limits.
5. The simulator stays pure. A match in progress must continue safely when this is deployed. Scenarios (extras, all_out, tie) must still work for every seed tested.
6. Credit "Simulation calibrated with data from Cricsheet, ODC-By 1.0" in the app, README and beside the table. Remove the "placeholder" wording.

TESTS: 1,000 simulated matches within 10% of the source for average total, wickets, boundaries and extras, using fixed seeds; extreme chases stay within limits; same seed gives the same match. The script checks that no fictional name matches a real player in the files.

FINISH: show a table of source, simulated and % difference. If a figure misses 10%, tell me; don't loosen the test. Run all tests and the build. Update SPEC, README, ARCHITECTURE and AI_LOG. Keep M2 "In progress", because compressed history is left. Don't commit or push. Short summary only.
````

**Response**

The simulator now uses probabilities measured from Cricsheet, and all four figures are within 10%. All 957 tests and the build pass. Nothing is committed or live yet.

**Source:** IPL seasons 2024, 2025 and 2026, using 210 of 219 matches. Averages for one innings, over 1,000 simulated matches:

| Figure | Source | Simulated | Difference |
|---|---|---|---|
| Total | 185.6 | 180.8 | -2.6% |
| Wickets | 6.07 | 6.01 | -1.0% |
| Boundaries | 24.95 | 24.31 | -2.6% |
| Extras (runs) | 8.90 | 8.33 | -6.4% |

- **Rare balls:** 5 runs count as 4. A no-ball is always one run. A wide worth more counts as that many one-run wides. A wicket has no runs.
- **Match in progress:** it carries on safely. The new build continued a match that the old version had left at 19/1 in my local database.
- **Names:** none of the 44 fictional players matches a real one, by surname and first initial, in any of the 1,243 files.
- **Bowler choice:** I also made each bowling type likelier in the overs where such bowlers really bowl. Before, any bowler was equally likely.

**Worth knowing**
- Cricsheet doesn't say who bowls spin. I count middle-overs bowlers with a stumping as spin, so that group is an estimate.
- Any bowler can get a stumping, even a fast one, because there is one dismissal table for all.
- The calibration adds no real names. "Virat Kohli" was already in some Ask, chat and commentary tests, and I left those alone.

M2 stays "In progress". The README and AI_LOG edits from the Replay live check are still uncommitted too.

## 26 Dec 2026, simulator calibration: live check

**Prompt**

````text
Commit everything as "Feature 9B: Cricsheet calibration", after checking that no Cricsheet files are staged, then push. When Render serves the new version, check that the match in progress continues with no missing seq, and that the Cricsheet credit shows on the page. In README's known limitations, remove the outdated placeholder line and list the rare-ball and spin estimates. Commit and push that, then report in a few lines.
````

**Response**

The calibration is live: I pushed it as `f53bc5f`, with no Cricsheet files staged, and Render was serving it 37 s later.

- **Match in progress:** it carried on across the deployment, from 65/2 (8.3) to 107/3 (13.0). All 82 balls so far, `seq` 20589 to 20670, are there, with none missing or repeated.
- **Credit:** it shows at the bottom of the live page, with working links to Cricsheet and the licence.
- **README:** the placeholder line was already gone, and Known limitations now lists the rare-ball and spin estimates. That and this log are in a second commit, also pushed.

Two gaps in play, neither of which lost a ball:
- One gap was 3.06 s, just over the 3 s limit, about when I pushed. I didn't look into the cause.
- Play had also stopped for about an hour until my first request, most likely because the free server was asleep. If the demo should stay live, it needs the outside monitor described in SPEC section 1.

## 26 Dec 2026, mobile interface, scorecard and accessibility

**Prompt**

````text
Read SPEC.md 3.12 and M7's parts of section 8, then src/web. SPEC.md is the source of truth.

Build only this: I open the site on a phone → the live score is always visible, and I can move between Live, Replay, Scorecard, Predict, Chat and Ask with one tap.

1. Navigation: six views with the score pinned above them. Switching views never reconnects the WebSocket, reloads data or loses typed text or a prediction. The address (#chat) opens that view, and the browser's Back button works. On wide screens, use the space for two columns.
2. Scorecard, missing today: for both innings, batting (runs, balls, 4s, 6s, strike rate, how out), extras, total, fall of wickets, and bowling (overs, runs, wickets, economy). Work it out in the browser from the current match's balls with one pure shared function that follows SPEC 3.7. It updates with each ball. No server changes.
3. Look: one clear, consistent style in plain CSS. Easy-to-read score, 44 px touch targets, visible focus, contrast of at least 4.5:1, light and dark by device setting, and reduced motion respected. No new fonts, images or UI library.
4. Accessibility: correct headings and landmarks, focus handled when views change, real table headers, nothing shown by colour alone. Screen readers must not be flooded: announce wickets, results and connection changes, not every ball.
5. Every view has loading, empty, error with retry, and reconnecting states. Add whatever is missing.

DO NOT BUILD: offline mode, install prompt, notifications, settings, charts or animations. If something seems missing, tell me.

TESTS: scorecard against a separate count for 200 simulated matches, including byes, wides, no-balls, run-outs, ties and an innings in progress; view changes keep the socket and typed text; an automated axe check on every view, logged in and out.

FINISH: all tests and the build. Check every view in the browser at 360 px and desktop width, and by keyboard only. Update README, ARCHITECTURE and AI_LOG, and mark M7 "In progress". Don't commit or push. Short summary only, with anything I should check on my phone.
````

**Response**

The six views work: the live score and tabs stay on screen, and each view is one tap away. The build passes, and so do all 977 tests. In the full run, two new browser tests failed because they checked the page too soon after a tap. I fixed those tests and ran that file four more times without a failure, but didn't repeat the full run. Nothing is committed or live.

- **Views:** switching keeps the connection, loaded data, typed text and predictions. `#chat` and the Back button work. On wide screens, the score and tabs are on the left and the view is on the right.
- **Scorecard:** it matches a separate count for 200 simulated matches, including innings in progress.
- **Accessibility:** axe finds no problems in any view, at 360 and 1280 px, light and dark, logged in and out. I also used every view by keyboard alone.
- **Screen readers:** they hear wickets, results and connection changes. New chat messages are also read out, but only while Chat is open.
- **Replay:** it now pauses when you leave it and continues when you return. So I replaced "Back to Live" with the Live tab, and added a "Current match" button for when you're watching an earlier match.

The new tests need Edge or Chrome installed, and add two developer-only packages, `axe-core` and `playwright-core`. My checks left a few test accounts and one chat message in your local development database.

**Check on your phone, once it's deployed**
- With the keyboard open in Chat and Ask, can you still see the score and what you type?
- Do all six tabs fit on one row, including with larger text?
- Does it follow your phone's dark mode, and is the score readable outdoors?
- With TalkBack or VoiceOver on, do you hear wickets but not every ball?

**Missing, for you to decide**
- A finished match's scorecard disappears as soon as the next match starts. You can still watch that match in Replay, but without a scorecard.
- A new batter appears on the scorecard only from their first ball at the crease, because the balls don't say who is coming in.

## 26 Dec 2026, mobile interface: live check

**Prompt**

````text
Run the full test suite once more, since those two tests were changed after the last full run. If everything passes, commit as "Feature 10A: Phone layout and scorecard" and push. If anything fails, stop and tell me. When Render serves the new version, open all six views once on the live link, check that balls keep arriving, then close the page. Report in a few lines.
````

**Response**

The new phone layout is live. All 977 tests passed in one full run, so I pushed it as `bfa850a`, and Render was serving it 39 s later.

- **Six views:** each one opened at phone width (360 px), logged out, with the score showing and no errors.
- **Balls:** they kept arriving on a single connection while I switched views. 10 came in, `seq` 21230 to 21239, with none missing, and the score went from 57/3 to 77/3.
- **Page:** closed afterwards.

M7 stays "In progress" until you've checked it on a real phone. I added this exchange to AI_LOG after the push, so that edit isn't committed.

## 26 Dec 2026, compressed downloads

**Prompt**

````text
Read SPEC.md 3.3 ("Serving the full history") and section 8 ("Evidence required"), then the balls endpoint in src/server/app.ts, hub.ts and commentary-store.ts. SPEC.md is the source of truth.

Do only this: make large downloads much smaller without changing what they contain or delaying a live ball.

1. GET .../balls with no limit and since missing or 0: compressed blocks of 500 balls, kept in memory and joined into ONE valid gzip stream, exactly as in SPEC. Compress without blocking live balls. A client that doesn't accept gzip gets the same data uncompressed.
2. When a ball's commentary changes, drop only its block. A second server can change lines during a deployment, so don't keep blocks for the first 3 minutes after startup.
3. Rate limit as in SPEC: only full downloads above about 10 MB compressed, 30 an hour per IP address, then 429 with Retry-After.
4. If a client disconnects or reads slowly, stop or wait. Never build the whole response in memory for one client.
5. Leaderboard: the default response stays complete, because outside tests may use it. Add optional ?limit= and ?userId=, returning the top entries plus that fan's own row. The page asks for the top 20 plus the user.
6. Compress other JSON responses over 1 KB, and the built JS and CSS files. Leave WebSocket compression off and record why: the server has 0.1 CPU.

DO NOT change the WebSocket, ball format, simulator or page design. If something seems missing, tell me.

TESTS
- Compressed and uncompressed responses contain the same balls, in order, once each, and match the WebSocket's since=0. Check with Node and a real browser.
- Lines added to the first, a middle and the newest block, also during a download, appear correctly in the next one.
- With 241,920 balls locally: size, time, peak memory (under 512 MB), and 50 live clients still get each ball within 1 s during a download.
- The rate limit, slow and disconnected clients, and leaderboard with and without limit, including ties and a user outside the top 20.

FINISH: full tests and the build. Give a before/after table of sizes. In SPEC section 8, mark only what was really measured, and keep the Render-at-full-size check "Not run". Update README, ARCHITECTURE and AI_LOG. Don't commit or push. Short summary only.
````

**Response**

A full download of 7 days of balls is now about 10 times smaller, with the same contents. All 1,005 tests and the build pass. Nothing is committed or live.

| Response | Before (bytes) | After (bytes) |
|---|---|---|
| Full history, 241,920 balls | 134,414,666 | 13,275,991 |
| Current match, 154 balls | 70,618 | 3,962 |
| Leaderboard on the page (53 fans before, top 20 after) | 5,918 | 654 |
| Chat history | 4,587 | 652 |
| JavaScript | 257,705 | 69,345 |
| CSS | 7,425 | 2,026 |

**With 241,920 balls on this PC**
- **Time:** the first download after a restart took 3.3 s, and later ones 0.04 s.
- **Live balls:** all 50 clients got every ball within 121 ms, including during downloads.
- **Memory:** it peaked at 415 MB, so there is under 100 MB to spare on Render's 512 MB.

The Render check at full size stays "Not run". The first download used 2.8 s of CPU here, so expect about 30 s or more on Render's 0.1 CPU.

**Worth knowing**
- **Smaller saving than it looks:** Cloudflare, in front of Render, already compressed these responses for visitors. I don't know whether Render counts bandwidth before or after that, so check its usage page after deploying.
- **Way around the limit:** SPEC limits only `since=0`, so `since=1` still returns nearly everything with no limit.
- **After a restart:** the first large download may not count towards the 30, because its size isn't known yet. For the first 3 minutes, each full download also reads the whole history from the database again.
- **After a database restore:** restart the server, or it could still send old blocks.

`npm run test:history` repeats the large measurement in under a minute.

Should I apply the same 30-an-hour limit to `since=1` and other very large downloads?

## 26 Dec 2026, memory limit for compressed downloads

**Prompt**

````text
Yes: apply the same 30-an-hour limit to any request without "limit" whose response would be above about 10 MB compressed, whatever its since. Estimate the size from the number of balls, so it also counts right after a restart. Smaller requests stay unlimited.

Before committing, make memory safe on Render's 512 MB:
1. Find what makes up the 415 MB, and say whether it includes the test's own clients.
2. Cap the kept blocks at a fixed size, dropping the least recently used.
3. Repeat the measurement with 1,350,000 balls, a realistic Node memory limit and two full downloads at once. The server must stay under 400 MB, and live balls must still arrive within 1 s.
4. If Render needs a changed start command or variable, give me the exact value.

Run the full suite and the build, and update the docs. If memory passes, commit as "Feature 10B: Compressed history" and push. If not, stop and show me the numbers. Short summary only.
````

**Response**

Memory passes: with 1,350,000 balls and two full downloads at once, the server peaked at 338 MB on this PC. All 1,005 tests and the build pass, so I pushed it as `f165398`. Render is serving it and balls are still being bowled, but I haven't measured memory or large downloads there.

- **The 415 MB:** it was the server alone, without the test's clients. In a repeat, about 250 MB of it was JavaScript heap, with only 42 MB still in use. The rest was garbage that Node hadn't cleared.
- **Memory limits:** Node's heap is now limited to 256 MB. Kept blocks are capped at 48 MB for each match centre, least recently used dropped first. Real lines should need about 41 MB by 31 Jan, so they should fit.
- **Live balls:** the slowest took 16 ms to arrive.
- **Download limit:** it now covers any `since`, and counts right after a restart. It starts at about 333,000 balls, or 9 to 10 days of play.

**One extra fix:** the first run at this size failed, with live balls up to 1.28 s late even when nothing was downloading. At the end of each over, the server was reading every ball ever stored. It now reads only the current match's, and scoring is unchanged. The live match would have slowed down the same way as January went on.

**On Render:** check the start command under Settings.
- If it is `npm start`, change nothing.
- If it is anything else, add this environment variable: `NODE_OPTIONS` = `--max-old-space-size=256`

The first full download at that size used 18 s of CPU here, so it could take 3 minutes or more on Render's 0.1 CPU. The Render check at full size stays "Not run". This exchange was added to AI_LOG after the push, so that edit isn't committed.

## 26 Dec 2026, live checks after the compressed history

**Prompt**

````text
Render's start command is now "node --max-old-space-size=256 dist/server/index.js". Record that in README's deployment steps, including why NODE_OPTIONS isn't used: it could also limit the build.

Then check the live link, one at a time, with no page open:
1. test:predict, because the query that scores each over was rewritten.
2. One full download of /api/matches/demo/balls: valid gzip, seq from 1 with none missing or repeated, and the time and size. Live balls must keep arriving within 3 s of each other meanwhile.
3. Load test: 50 clients, 300 s.

Record the real results. Mark M2 "Done" only if 1 and 2 pass, and say that the full-size Render check is still "Not run". Mark M3 "Done" only if every part of it in SPEC passes; otherwise say exactly what is left. Commit and push README, SPEC and AI_LOG only. End with one table: check, result, limit.
````

**Response**

All three live checks passed. M2 is now "Done", but M3 stays "In progress". README, SPEC and AI_LOG are committed and pushed, and README has the new start command and why `NODE_OPTIONS` isn't used.

**Left for M3**
1. **Close codes:** 4400, 4404 and 1001 don't reach clients on Render, though they work locally. No fix has been found.
2. **Long histories:** the local test in SPEC of 50 clients with `since=0` over the WebSocket, at 1 and 7 days of history, hasn't been run on the real server.
3. **Shared blocks:** SPEC 3.5 says that clients catching up share recent blocks of history. The server still reads them separately for each client.

The full-size check on Render (241,920 balls) is still "Not run": the live history is about a tenth of that.

| Check | Result | Limit |
|---|---|---|
| `test:predict` | Passed: 8 runs in the over, the right points, and all 54 ranks right | All correct |
| Full download: balls | 22,140, `seq` 1 to 22140, none missing or repeated | None missing or repeated |
| Full download: format | One valid gzip stream | Valid gzip |
| Full download: size and time | 680,683 bytes (11,269,071 uncompressed) in 4.8 s | None set |
| Longest gap between live balls during the download | 2.61 s | 3 s |
| Load test: missing, repeated or out-of-order balls | 0 of 119 | 0 |
| Load test: first to last client | 326 ms at most | 1 s |
| Load test: longest gap between balls | 2.72 s | 3 s |

## 26 Dec 2026, offline scorecard

**Prompt**

````text
I checked the live site on my phone on 26 Dec and it passed. Mark M7 "Done" in README with that date.

Read SPEC.md section 2 (bonus) and 3.12, then src/web, vite.config.ts and how the server sends static files.

Build only this: I open the site once, lose my connection, open it again → the scorecard still shows, clearly marked as saved.

1. A web app manifest and simple original icons, so the site can be installed on a phone. No plugins or new runtime packages.
2. A small service worker that keeps only the app's own files. Never cache API responses, tokens or the WebSocket. Load the page from the network first, so a new deployment is never hidden by an old copy, and remove old files after an update.
3. Save the current match's balls and details in IndexedDB as they arrive, at most once every few seconds. Also keep the last finished match. Delete anything older.
4. Offline, or while the server is waking up: show the saved score and full scorecard with "Offline: saved at 14:32". Never call it live. Let me switch between the two saved matches. Also offer the last finished match's scorecard when online.
5. Predict, Chat, Ask and Replay say they need a connection, and keep any typed text. Never queue an action to send later.
6. When the connection returns, go live without a refresh, with no ball missing or repeated.
7. If storage is blocked or full, the live site works exactly as before.

DO NOT BUILD: push notifications, background sync, offline chat or install pop-ups. No server changes beyond serving the new files with correct types and cache headers.

TESTS, in the real browser: load, go offline, reload, and the scorecard matches the server's; reconnect; first visit while offline; an update replacing the old version; blocked storage; no token or API reply in any cache; axe on the offline page.

FINISH: full suite and the build. Update SPEC, README, ARCHITECTURE and AI_LOG. Mark the bonus "In progress". Don't commit or push. Short summary only, with what to check on my phone.
````

**Response**

The offline scorecard works locally: open the site once, lose the connection, open it again, and the score and full scorecard appear with "Offline: saved at 14:32". All 1,024 tests and the build pass. M7 is marked "Done" (26 Dec) and the bonus "In progress". Nothing is committed or live.

- **Tested in a real browser:** everything on your list, plus full storage and a server that is still waking up. The offline scorecards of both matches equal the server's.
- **Two scorecards:** "Current match" and "Last finished match", online too. If your device didn't follow the last finished match, the page downloads it once.
- **Live label fixed:** the page now drops its connection as soon as the phone says it is offline. Before, it could go on showing "Live" for a while.

**Worth knowing**
- **An old version can still show in one case:** if the server takes over 4 s to answer, the saved page opens instead. Without that, you would wait for the server to wake up. The new version comes the next time the page loads normally.
- **The last ball or two may be missing offline,** because the match is saved every 3 s.
- **A first visit without a connection** shows the browser's own error page, which no site can change.

**Check on your phone, once it's deployed**
1. Open the site and wait 10 seconds. Turn on airplane mode, close the page and open it again. Do you see the saved score, and does "Last finished match" work?
2. Turn airplane mode off. Does it go live without a refresh?
3. Type a chat message without sending it, then turn airplane mode on and off. Is the text still there, and was nothing sent?
4. Install it from the browser's menu (on iPhone: Share, then Add to Home Screen). Is the icon right? Open the installed app once online, then repeat step 1 in it.
5. Open the site after it has been idle for 15 minutes or more. Does the saved score show while the server wakes up?

## 26 Dec 2026, offline scorecard committed

**Prompt**

````text
commit as "Feature 11: Offline scorecard" and push
````

**Response**

The offline scorecard is live, pushed as `d8f38cf`. The new version was up about a minute and a half after the push.

I checked it once on the live link in a desktop browser at phone width. After going offline and reloading, it showed the same score with "Offline: saved at 19:27", and the last finished match opened. Back online, it went live without a refresh, and the next 3 balls came in order with no errors. The bonus stays "In progress" until you've checked it on your phone.

**One problem to fix:** just after the push, Cloudflare, in front of Render, answered my command-line checks with a "prove you're human" page (429) for about a minute. If a returning visitor ever gets that page, the new service worker would treat it as a failed load and show the saved match instead. They would never see the check, so they could stay "Offline" until Cloudflare stopped asking. I haven't seen this happen in a browser. The fix is small: let Cloudflare's page through.

This exchange was added to AI_LOG after the push, so that edit isn't committed.

Should I make that fix and test it, without committing?

## 26 Dec 2026, Cloudflare's check and the saved page

**Prompt**

````text
Make the fix
````

**Response**

Fixed: if Cloudflare asks a returning visitor to prove they're human, they now see that page instead of the saved match. The new browser test fails without the fix and passes with it. All 1,025 tests and the build pass. Nothing is committed or live.

The full suite needed three runs, and the first two led to two more small changes:

- **Updates arrive sooner:** in the first run, a new version hadn't replaced the old one within 10 s. I couldn't make that happen again, so I don't know the cause. The page now asks for a new version as soon as it opens, which cut the wait from about 2.6 s to 1.1 s in repeated tests.
- **A scoring test that failed by chance:** it expected more than 90 predictions, but a short random match gave exactly 90. It now checks that every prediction is still waiting, which is what it was meant to prove. Scoring itself is unchanged.

SPEC, ARCHITECTURE and AI_LOG are updated.

Should I commit this as "Fix Cloudflare check hidden by the saved page" and push it?

## 26 Dec 2026, shared catch-up history, backups, and a failed chat check

**Prompt**

````text
GitHub only has the offline scorecard and the Cloudflare fix. Run git status and tell me in 5 lines what exists locally for shared catch-up history (hub.ts) and backup/restore. Then finish what is missing, in this order. Stop if anything fails.

1. Shared catch-up history as in SPEC 3.5: clients needing the same 500 balls share one database read and one prepared copy, a small fixed cache, blocks dropped when commentary changes, the same 3-minute startup rule as REST. Test 50 clients with since=0 together. Measure locally at 34,560 and 241,920 balls: memory under 400 MB, live delay under 1 s. Full suite, commit, push.
2. Backup and restore as in SPEC section 5: npm run backup, restore and compare. The live database is read-only, restore works only into a local database, and .env.backup and the backups folder are ignored by Git and never printed. Do two real backups, restore and compare. Full suite, commit, push.
3. On the live link, one at a time: test:auth, test:predict, test:chat, test:ask, then the load test with 50 clients for 300 s.
4. Docs: record the real results. Update M3, UNTESTED only if the comparison passed, "early build", "Everything else in the description above is planned", and SPEC's status line. Tick only the true items in SPEC section 9. Update AI_LOG, commit, push.

End with one table (step, result, commit id) and the output of git status.
````

**Response**

I stopped at step 3, because `test:chat` failed on the live link. Steps 1 and 2 are finished and pushed. `test:ask`, the load test and step 4 weren't run.

**What failed:** two chat replies took 2.64 s and 2.94 s, and the limit is 2.5 s. Everything else in `test:chat` passed: abuse was blocked, and the sixth message was refused. This work didn't touch the chat code. The likely cause is Gemini being slow: the server waits up to 2 s for it, which leaves only 0.5 s for the network and the database. I haven't confirmed that.

| Step | Result | Commit |
|---|---|---|
| 1. Shared catch-up history | **Passed.** 50 clients with `since=0`: each ball read from the database once, none missing or repeated. At 34,560 balls: 216 MB, slowest live ball 54 ms. At 241,920: 233 MB, 69 ms. All 1,032 tests pass | `bce8aea` |
| 2. Backup and restore | **Passed.** Two real backups (23,801 `demo` balls, then 723), restored in 5.6 s, and all 18 comparisons with the live database match. All 1,040 tests pass | `346f919` |
| 3. `test:auth` | **Passed** | |
| 3. `test:predict` | **Passed** | |
| 3. `test:chat` | **Failed:** slowest reply 2.94 s, limit 2.5 s | |
| 3. `test:ask`, load test | Not run | |
| 4. Docs | Not done, except the README and ARCHITECTURE sections for steps 1 and 2. M3, "UNTESTED", "early build" and SPEC are unchanged | |

**Worth knowing**
- **Late AI lines:** 91 balls were waiting for a line at backup 1, and none had one by backup 2. So picking up late lines is proven only by the tests, not by the real backups.
- **README correction:** I pushed a wrong reason for the 614 balls exported again in backup 2. It is corrected locally, but not committed.
- **Losing the live database:** `npm run restore -- --after-loss` makes a local copy ready to take over, but moving it to a new live database hasn't been rehearsed.

`git status`: on `main`, up to date with GitHub. Two files are changed but not committed: `AI_LOG.md` (this exchange) and `README.md` (the correction).

SPEC says what to do when this happens: lower the 2 s limit for Gemini. I recommend 1.5 s, which would have kept both replies under 2.5 s if Gemini was the cause. The cost is that more messages would be checked by the local rules instead of AI.

Should I lower it to 1.5 s, test and push it, then go on from `test:chat`?

## 26 Dec 2026, live checks finished and docs brought up to date

**Prompt**

````text
Keep Gemini's 2 s chat limit. Don't lower it. AI moderation is required by the brief; the 2.5 s reply limit is ours. The database shows AI checked 4 of the 5 clean messages in that run.

1. Change SPEC 3.10: the 2.5 s reply time is a target. If it is missed, report it; don't shorten the AI limit. Commit the README correction too.
2. On the live link, one at a time: test:chat once more, test:ask, then the load test with 50 clients for 300 s. If test:chat misses only the 2.5 s target, record both runs and continue. If abuse gets through or the sixth message isn't refused, stop.
3. Finish the docs: M3, the backup result instead of "UNTESTED", "early build", "Everything else in the description above is planned", SPEC's status line, and only the true ticks in SPEC section 9. Keep M5 "In progress" with its reason. Say that moving a backup to a new live database hasn't been rehearsed.
4. Run the full suite only if code changed. Update AI_LOG, commit and push.

End with one table and the output of git status.
````

**Response**

All three live checks passed, and the docs are finished and pushed. Gemini keeps its 2 s limit for chat. No code changed, so I didn't run the full suite again.

| Step | Result | Target or limit |
|---|---|---|
| `test:chat`, first run | Abuse blocked, sixth message refused. **Slowest reply 2.94 s: target missed.** AI checked 4 of 5 clean messages | 2.5 s target |
| `test:chat`, second run | **Passed.** Slowest reply 2.36 s. AI checked only 2 of 5 clean messages | 2.5 s target |
| `test:ask` | **Passed.** All 6 answers right, slowest 4.16 s. Gemini understood 5 questions, keywords the other | 5 s |
| Load test, 50 clients, 300 s | **Passed.** 119 balls, 0 missing or repeated, at most 275 ms from first to last client | 1 s |
| The same, longest gap between balls | **Passed,** but close: 2.94 s | 3 s |
| Backup before the deployment | Backup 3 complete and checked | |
| Docs | SPEC, README and ARCHITECTURE updated | |

- **M3** stays "In progress" for one reason: close codes 4400, 4404 and 1001 don't reach clients on Render.
- **M5** stays "In progress" because a slow Gemini leaves some messages to the local rules.
- **SPEC section 9:** I ticked 6 more items: public repo with commits on each build day, no secrets in the repo or its history, ARCHITECTURE, restore from backups, commentary measured live, and the AI notice in chat. The README item stays open, because the fan test login is still missing.
- **README fix:** it said that Git ignores `supabase-ca.crt`. The file is in the repo, which is safe, because it is Supabase's public certificate.
- **Commentary is slower until about 13:30 IST tomorrow.** (Corrected: this first said 12:30.) Today's 128 Gemini requests for watched matches are used up, partly by my load tests. AI lines now arrive every 20 minutes, with automatic ones shown meanwhile.

## 26 Dec 2026, fan login, bonus done and doc corrections

**Prompt**

````text
The live database was reset on 26 Dec. Don't change any code.
- README "Test logins": Fan is judge@example.com / Judge123$.
- The offline scorecard passed on my phone on 26 Dec. Mark the bonus "Done".
- Render has no payment method, and the Gemini project has no billing account.
- O2: I will [suspend all five other Render services / keep these running: names] from 1 to 31 January.
- AI_LOG says the Gemini quota resets at 12:30 IST. It is 13:30 IST. Correct it.
- SPEC section 7: a local restore has now been tested, so replace "untested until a restore passes".
Tick only the matching items in SPEC section 9. Update AI_LOG, commit and push. Show me git status.
````

**Response**

Everything is updated and pushed except O2: your message still had both choices in brackets, so I left it open and unticked.

- **Fan login:** it's in the README. In a backup of the reset database, the account exists as a fan and the password matches. I didn't log in with it on the live site.
- **Bonus:** marked "Done" in README and SPEC.
- **SPEC section 7:** it now says that a restore to a PC passed on 26 Dec, and that moving a backup to a new live database is not rehearsed.
- **SPEC section 9:** I ticked 2 items: the README item, now that it has the fan login, and no payment method or billing.
- **Quota time:** corrected to 13:30 IST in AI_LOG, with a note that it first said 12:30.
- **The reset:** I added a line to the README saying that the earlier checks were made before it, so their ball numbers no longer match. The restore result is also from before it. A backup of the new database worked.

No code changed, so I didn't run the test suite.

For O2, will you suspend all five other Render services from 1 to 31 January, or keep some running, and which?

## 26 Dec 2026, match summary on Live, Replay and offline

**Prompt**

````text
Read src/shared/scorecard.ts, scoreboard.ts and src/web (Live, Replay, Scorecard, offline). Build only this, in the browser. No server, API or database changes, and don't change any existing formula.

On Live, Replay and the offline view, add a compact match summary:
1. Current batters: R, B, 4s, 6s, SR, with * and hidden text for who faces next. Use the simulator's own strike rule from one shared function. After a wicket, show "New batter coming in" until their first ball.
2. Current and previous bowler: O, M, R, W, Econ. Also add M to the full scorecard. A maiden is a completed over of 6 legal balls with no runs against the bowler: byes and leg-byes don't spoil it, wides and no-balls do.
3. Partnership: all runs added since the last wicket, extras included, and legal balls.
4. Last wicket: batter, how out, runs (balls), team score and over.
5. Last 5 overs: runs and wickets in the last 30 legal balls. Hide it before then.
6. Recent: the last 12 deliveries, with over breaks.
7. In a chase: "Need X runs from Y balls" and required rate = runs needed x 6 / legal balls left. Hide it when the match ends.

Label the run rate "CRR". Keep our own design, real table headers, 360 px, keyboard and contrast rules. Don't announce these changes to screen readers.

TESTS: compare with a separate count for 200 simulated matches, including wickets, run-outs at either end, extras, maidens with byes, innings changes, ties and the last ball. Existing tests must pass.

FINISH: full suite and the build. Check all three views in the browser at 360 px and desktop width. Update README and AI_LOG. Don't commit or push. Short summary only.
````

**Response**

The match summary is on Live, Replay and the offline view, and the full scorecard now has an M column. Nothing is committed or pushed.

- **Tests:** the build passes, and so do 1,045 of 1,046 tests in the full suite. The other, "after downtime bowls one ball at once, then waits as usual", took 415 ms against a 300 ms limit. README already lists it as sometimes failing under load, and it passed when I reran its file alone.
- **200 matches:** the summary matches a separate count after every ball, and who faces next matches the simulator's own state.
- **Browser:** I checked all three views at 360 px and 1280 px. Nothing overflows sideways.
- **One server file changed:** to share the strike rule, I moved it out of `simulator.ts` into `endsAfter` in `src/shared/scoreboard.ts`. The rule is the same.
- **Existing tests edited:** the scorecard and offline tests now expect the M column.

Three choices of mine:
- The summary covers the current innings only, so between innings it shows just the chase.
- "Last 5 overs" includes a wide or no-ball bowled just before the first of the 30 legal balls, so it is right at the end of an over.
- The full scorecard's total still says "run rate", because a finished innings has no current rate.

## 26 Dec 2026, match summary on the live link

**Prompt**

````text
Commit this as "Match summary on Live, Replay and offline" and push. When Render serves it, check on the live link that balls keep arriving and the summary matches the Scorecard view, then close the page. Report in three lines.
````

**Response**

1. Committed as `07c3845` and pushed; Render was serving it by 22:32 IST.
2. On the live link, 20 balls in a row (1282 to 1301) arrived in 50 s with none missing or repeated, at most 2.6 s apart. The batters, bowlers, partnership and last wicket's score matched the Scorecard view at every reading, and the page is closed.
3. This exchange is added to AI_LOG.md but not committed, because it came after the commit.

## 26 and 27 Dec 2026, scoreboard look on the branch ui-scoreboard

**Prompt** (with a picture of the wanted Live view)

````text
Restyle the app like the attached picture: an old manual cricket scoreboard. Work on a new branch, ui-scoreboard. This is layout and styling only: reuse the existing match summary, scorecard and prediction code. No server, API, database or formula changes.

LIVE, top to bottom
1. Green board with black number tiles: batting team, total, wickets, overs; both batters with balls and runs, marking who faces next; then four tiles. In a chase: target, to win, balls left, last out. In the first innings: extras, balls left, partnership, last out.
2. One line: run rate, required rate in a chase, partnership.
3. This over: bowler, then a tile per ball. Fours, sixes and wickets stand out by text as well as colour.
4. One-tap prediction for the next over.
5. Commentary with its AI or Automatic labels, then the rest of the existing summary (bowling figures, last wicket, last 5 overs, recent balls) in a compact section. Don't show any figure twice.

OTHER VIEWS
Same colours and tile style, with a compact score bar pinned on top. On Live, show that bar only once the board has scrolled away. Keep all six tabs and every feature.

RULES
- Tile font: Bebas Neue, stored in the project with its licence. System fonts elsewhere.
- Light and dark, contrast 4.5:1, 44 px targets, 360 px with the longest names, two columns on wide screens.
- Screen readers hear "131 for 1", not separate tiles, with no new announcements.
- Offline, Replay, reconnecting, loading, error and between-innings states must work and look right.

FINISH: axe on every view, full suite and the build. Show me Live in both innings, Scorecard, Predict and Chat at 360 px, and Live on desktop. Update README and AI_LOG. Commit to the branch only; don't merge or push. Short summary.
````

**Response**

The scoreboard look is done and committed to `ui-scoreboard`. Nothing is merged or pushed, and no server, API, database or formula code changed. The six pictures are above.

**Checks**
- **axe:** no problems in any view, in light and dark, at 360 px and desktop, online and offline.
- **Build:** passes.
- **Full suite:** 1,049 of 1,050 passed. The failure is a server timing check in `tests/servers.test.ts`: a ball took 361 ms against a 300 ms limit. It comes and goes: that group of tests then failed once and passed once, and the file passed 3 out of 3 times alone. This branch doesn't touch that code, but I didn't run the same comparison on `main`.
- **Bug fixed on the way:** adding the font stopped the page from being saved for offline use. The offline tests caught it.

**Choices to check**
- **Prediction strip:** it sits above the commentary, as in your list. The picture has it at the bottom.
- **Logged out:** the strip asks visitors to log in instead of showing the three buttons.
- **Commentary:** each ball shows one line, as in the picture. The plain description gives way to the AI or Automatic line when it arrives.
- **Moved off Live:** the current batters' fours, sixes and strike rates are now only in Scorecard, because your list for Live leaves them out.
- **First innings:** the partnership's runs are on the board, so the line below shows only its balls.

## 27 Dec 2026, fours, sixes and strike rate on the board

**Prompt**

````text
Two things on the ui-scoreboard branch:
1. On the Live board, add a small second line under each batter: fours, sixes and strike rate, for example "10 fours, 3 sixes, SR 189.19". Reuse the existing figures. It must fit at 360 px with the longest names, with contrast of at least 4.5:1, and must not make the board jump between balls.
2. Run the interface and offline tests, axe and the build. Commit, then push only this branch: git push origin ui-scoreboard. Don't merge into main.
Save the six updated pictures to a folder that Git ignores and tell me where it is.
````

**Response**

Each batter on the board now has a second line with fours, sixes and strike rate. It is committed and pushed to `ui-scoreboard` only; `main` is unchanged.

- **"on strike" moved:** it now starts the second line instead of following the name. Beside a long name it wrapped, which would have made the board taller. Replay's board has the new line too.
- **Fit and height:** at 360 px, "Kabir Ashbourne-Vale" fits with "on strike", "12 fours, 10 sixes, SR 245.45" and "60 balls". The board stayed the same height at the four points tested: during the first innings, right after a wicket, one ball later and in the chase. It still grows for a message, such as at the end of an innings.
- **Checks:** all 32 interface and offline tests pass, including axe in light and dark, which checks the 4.5:1 contrast. The build passes. I didn't rerun the rest of the suite.

The six pictures are in `D:\KrikBuzz\trial-output\scoreboard-pictures`, which Git already ignores. They show a simulated match with sample chat, leaderboard and commentary text.

## 27 Dec 2026, names that fit any system font, and the scoreboard goes live

**Prompt**

````text
On ui-scoreboard: the test "fits the longest names at 360 px" fails with a wider system font (Inter): in Replay, .player is wider than its space. Make it fit with any system font: use a slightly smaller name on narrow boards, and as a last resort shorten it with "…" while screen readers still get the full name. Row height must not change. Extend the test to use a font about 10% wider.

Run the interface and offline tests, axe and the build. If they pass, commit, merge into main and push. When Render serves it, check all six views on the live link, that balls keep arriving, and that offline still works. Close the page. Short summary.
````

**Response**

The names now fit, and the scoreboard look is live. It is commit `4425fe4`, merged into `main` and pushed. Render was serving it by 12:37 IST.

- **Fix:** Replay's narrower board uses 16 px names instead of 18 px, and 12 px for the line below instead of 13 px. If a font is still too wide, the text ends in "…" on screen only, so screen readers get all of it. The row height is unchanged.
- **Test:** it now also uses the device's font made 10% wider, where everything must fit, and 50% wider, where the name must shorten. Without the fix, it fails in Replay as you saw. I widened the usual font and didn't test with Inter itself.
- **Local checks:** all 32 interface and offline tests pass, including axe, and so does the build. I didn't rerun the rest of the suite.
- **Live link, at 360 px and logged out:** all six views load with no axe problems, sideways scrolling or page errors. 16 balls in a row arrived (4159 to 4174), at most 2.8 s apart. Offline, after a reload, Live and Scorecard showed the saved match, and the page went live again by itself. The page is closed.
- **Not checked live:** predicting, chatting and asking while logged in.

This exchange is added to AI_LOG.md but not committed, because it came after the commit.

## 27 Dec 2026, match picker and player figures

**Prompt**

````text
Create a branch, match-picker, from the updated main. Two parts, one commit each. Don't change existing figures or formulas. Never return the match seed or cycle number.

1. MATCH PICKER. Add a read-only, public GET /api/matches/:id/history: the last 20 finished matches, newest first, with matchStartSeq, both teams, both innings' scores, result, venue and end time. One efficient query, under the shared database limit. In Replay, list them with the current match first. Choosing one replays it, loading only that match's balls, at most 300 a request. Loading, empty and error states with retry.

2. PLAYER PANEL. On Live and Scorecard, each player's name is a button that opens their figures for this match. Batter: runs, balls, 4s, 6s, SR, dot balls, how out, runs by over. Bowler: overs, maidens, runs, wickets, economy, dot balls, wides, no-balls, runs by over. Worked out in the browser. Escape or Close returns focus to the name. Must work offline.

TESTS: history against the database, including ties and fewer than 20 matches; player figures against a separate count for 200 simulated matches; axe, keyboard, 360 px.
FINISH: full suite and the build. Update SPEC, README and AI_LOG. Push only this branch; don't merge. Short summary.
````

**Response**

Both parts are done on `match-picker`, one commit each, and only that branch is pushed. Nothing is merged, and existing figures and formulas are unchanged.

**Match picker**
- `GET /api/matches/:id/history` returns the last 20 finished matches from one query, under the shared limit. It took about 5 ms on this computer with a week of balls (241,920).
- It never returns the seed or cycle number. I added one field you didn't list, `lastSeq`, the match's last ball, so Replay can request exactly that match's balls.
- In Replay, "Choose a match" opens the list, with the current match first.

**Player panel**
- Names are buttons on the board, in the tables, this over, the last wicket and the fall of wickets. Names inside other text, such as "c Cole b Boll" or commentary, are not.
- The scorecard's fall of wickets is taller, to give each name a 44 px target.
- **Dot balls:** the project had no definition, so please check mine. For a batter, it is a ball faced with no run off the bat. For a bowler, it is a legal ball with no run against them. Byes and leg-byes count against neither.

**Checks**
- **Full suite:** 1,065 of 1,066 passed. The failure is the server timing check in `tests/servers.test.ts` that also failed in the scoreboard work: 353 ms against a 300 ms limit. Its file then passed 3 out of 3 times alone.
- **New tests:** they cover everything you listed, including ties, fewer than 20 matches and the 200 simulated matches. The panel was also tested offline.
- **Build:** passes.

SPEC, README, ARCHITECTURE and AI_LOG are updated.

## 27 Dec 2026, match picker live, and the docs checked

**Prompt**

````text
Merge match-picker into main and push. This is the last code change: from now on, only docs, unless something is broken.

When Render serves it, on the live link, one at a time:
1. GET /api/matches/demo/history returns finished matches, with no seed or cycle number.
2. In a real browser at 360 px: all six views, a player panel, replaying an earlier match, and offline then online again. No page errors.
3. Load test: 50 clients, 300 s, without sign-ups. Don't run any script that creates accounts or chat messages.

Then the docs:
- Record the results in README with the date.
- Check every README feature, link and command against what is really there. Fix anything outdated.
- Make sure README states each limitation from SPEC section 1 and each "Evidence required" row that hasn't passed.
- Tick only the true items in SPEC section 9 and list what is left.
- Update AI_LOG. Commit and push, docs only.

End with one table and the list of unticked items.
````

**Response**

`match-picker` is merged into `main` and live, all three live checks passed, and the docs are updated and pushed.

**The demo stops when nobody visits.** Since the database reset, play has stopped for 3 h 9 min and for 8 h 56 min overnight. The free server sleeping is the likely cause, but I didn't check Render's log. The brief asks for an always-live match, so this is the biggest gap left. An outside monitor that opens `/api/health` every 5 minutes would make it rarer, but Render may object to that. README now says this near the top.

**README fixes**
- It now has a table with every free-plan limit from SPEC section 1 and what was measured, and a list of the evidence that is still missing.
- I corrected the file sizes, the reset time, the flaky test note and the commentary target, and added the new features.
- All links, file paths and commands exist. I didn't run every command again.

**Not checked:** anything that needs a login, including the fan test login, and the new look on a real phone.

| Check | Result |
|---|---|
| History endpoint | Passed: 20 matches, all equal to a separate count of their balls, no seed or cycle number |
| Browser at 360 px | Passed: six views, player panel, an earlier match, offline and online again, no page errors |
| Load test, 50 clients, 300 s | Passed: 119 balls, none missing, repeated or out of order. At most 288 ms between clients, longest gap 2.87 s |
| AI commentary | All 3,934 balls over an hour old have an AI line |
| SPEC section 9 | 1 item newly ticked ("Evidence required" passed or reported), 11 of 18 in all |

**Still unticked in SPEC section 9**
1. Live link in a private window, on a phone and after 30 idle minutes: the idle test hasn't been done.
2. Contract and 50-client tests on the live link: the 50 clients pass, but close codes 4400, 4404 and 1001 don't get through Render.
3. Admin login sent privately.
4. Three-line description.
5. README states every limitation with measured results: all are stated, but monthly bandwidth and the live database size haven't been measured.
6. Account limits filled in: Render's December hours and Gemini eligibility are blank.
7. Gemini eligibility checked.

## 27 Dec 2026, age and region notice, and measurements

**Prompt**

````text
One small text change, then docs. Nothing else.

1. In the page footer and beside the sign-up form, add: "Demo for people aged 18 or over, outside the EEA, Switzerland and the UK." Check 360 px and contrast. Run the interface and offline tests, axe and the build.
2. SPEC and README, 27 Dec: Gemini terms read. Developers must be 18 or over; apps must not be aimed at or likely to be used by under-18s; EEA, Swiss and UK users need the paid service. The notice was added for this, but it doesn't block anyone, so list that as a limitation.
3. Record these Render and Supabase measurements: about 151 MB of bandwidth from 24 to 27 Dec, load tests included; memory at most 96 MB on 27 Dec; live database 13 MB.
4. Render hours used in December: [number from Render's Billing page].
5. Three-line description: add it to the top of README:
"Krikbuzz Live is a real-time match centre for simulated T20 cricket, with ball-by-ball scores that recover missed balls after a dropped connection. Fans predict each over for leaderboard points, chat with AI moderation, read AI commentary and ask questions answered from match data. It also has replay, a scorecard that works offline, and probabilities calibrated from Cricsheet data."
6. Tick only the SPEC section 9 items this completes. Update AI_LOG, commit and push. Check that the live site comes back. Short summary.
````

**Response**

The notice is in the page footer and on the sign-up form, and the docs are updated.

- **Checks:** all 63 interface and offline tests pass, including axe, which checks contrast in light and dark. The notice fits at 360 px, and the build passes. I didn't run the rest of the suite.
- **Docs:** SPEC and README have the Gemini terms, the limitation that the notice blocks nobody, your Render and Supabase figures, and the three-line description.
- **Bandwidth:** the 151 MB is recorded as a total, not as proof of staying under 5 GB a month. That evidence row still says "Not run".
- **Render hours: still blank.** Your message had the placeholder "[number from Render's Billing page]" instead of a number.

**SPEC section 9:** 3 items newly ticked: the three-line description, Gemini eligibility, and README limitations with measured results. 4 are left:
1. Live link in a private window, on a phone and after 30 idle minutes.
2. Contract and 50-client tests on the live link, because of the close codes.
3. Admin login sent privately.
4. Account limits filled in, which needs only the Render hours.

The live site was checked after this entry was committed.

## 27 Dec 2026, M3 and M5 done with known limits, and a public admin login

**Prompt**

````text
Docs only. Don't change code or tests.

1. README feature status: change M3 and M5 from "In progress" to "Done, with a known limit". Keep the explanations. The limits miss our own stricter targets, not the brief. Fix every other line that calls them in progress, including the Status paragraph and SPEC.md.

2. README "Test logins", Admin row: `admin@example.com` / `Admin123$`. Add: "Public demo admin. It can only start the extra `sandbox` match." .

3. Update every line in README and SPEC.md that says the admin login is sent privately. Record the change as my decision: the submission form has no private field.

4. Replace the description at the top of the README with:
Krikbuzz Live is a real-time match centre for simulated T20 cricket: live scores that recover missed balls, over predictions, moderated chat, AI commentary and Ask the match.
Built with TypeScript, React, Fastify, WebSockets and PostgreSQL. Every ball is saved with a sequence number before it is sent, and Ask takes its numbers from stored data, not from the AI.
Next, I'd run several servers with Redis pub/sub, add push notifications for wickets and write AI innings summaries.

5. Add this to AI_LOG.md in its usual format.

Check that no other line contradicts these. Show me the diff, then stop. Don't commit or push.
````

**Response**

The docs are changed as you asked, but not committed or pushed. No code or tests changed.

- **M3 and M5** now say "Done, with a known limit" in README, and SPEC and ARCHITECTURE no longer call them in progress. README also explains what that status means, because its rule was that "Done" needs every test to pass live.
- **M5 wording:** README calls the 2.5 s reply target ours, not the brief's. It doesn't say that about local rules deciding when Gemini is slow, because SPEC and your note of 26 Dec say the brief requires AI moderation.
- **Admin login:** it is in README's "Test logins". SPEC section 1 records it as your decision, and the section 9 item is reworded and ticked.
- **Description:** replaced. README and SPEC now say Redis scaling and innings summaries aren't in this build, so they fit your "Next" line.

**Before you push:** I didn't check that this admin login works on the live site. Render's `ADMIN_EMAIL` and `ADMIN_PASSWORD` must match it. If the email changes, the old admin account stays an admin.
