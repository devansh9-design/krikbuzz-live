# Krikbuzz Live

Krikbuzz Live is a real-time match centre for simulated T20 cricket: live scores that recover missed balls, over predictions, moderated chat, AI commentary and Ask the match.
Built with TypeScript, React, Fastify, WebSockets and PostgreSQL. Every ball is saved with a sequence number before it is sent, and Ask takes its numbers from stored data, not from the AI.
Next, I'd run several servers with Redis pub/sub, add push notifications for wickets and write AI innings summaries.

A real-time cricket match centre: live ball-by-ball scores, over predictions with a leaderboard, fan chat, AI commentary and "Ask the match". The demo plays a continuous series of **simulated** T20 matches between fictional teams.

**Status: all mandatory features are built and on the live link.** M3 and M5 are done, each with a known limit that the table below explains. The offline scorecard bonus is done. Simulated T20 matches play one after another by themselves, one ball every 2.5 s, and every open page shows each ball as it happens. Every ball is saved in PostgreSQL first, so play continues after a restart, and a page that loses its connection gets the balls it missed. Visitors can sign up and log in, predict the runs in the next over, climb a leaderboard and chat, and an admin can start an extra match called `sandbox`. Balls get a line of AI commentary soon after they are bowled, and logged-in fans can ask questions about the current match. The page has six views, Live, Replay, Scorecard, Predict, Chat and Ask, with the live score always on screen. Any stored match can be played again in Replay, and a player's name opens their figures for the match. Watching never needs a login.

**The demo isn't always running.** The free server sleeps when nobody visits. Between 26 Dec at 21:39 and 27 Dec at 13:28 IST, play stopped twice, for 3 h 9 min and 8 h 56 min ([details](#limits-of-the-free-plans)).

**Live link:** https://krikbuzz-live-z1it.onrender.com (first deployed on 24 Dec 2026: Render's free plan and a Supabase database, both in Singapore). The free server sleeps after 15 minutes without visitors, so the first visit can take about a minute. The live database was reset on 26 Dec 2026 at about 21:39 IST. Checks dated before that used the old one, so their ball numbers no longer match the live match.

## Documents

| File | Purpose |
|---|---|
| [SPEC.md](SPEC.md) | The main document: requirements, decisions, API, database, plan and tests |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Diagram, data model and trade-offs |
| [AI_LOG.md](AI_LOG.md) | Prompts given to the AI assistant, and its responses |

## Feature status

A feature is marked **Done** only once its tests pass on the live link. **Done, with a known limit** means that it works there but misses a target, which its row explains.

| Feature | Status |
|---|---|
| M1 Auth and roles | **Done.** `test:auth`, the login limit and the 50 sign-up test passed on the live link on 25 Dec 2026 |
| M2 Live feed and scoreboard | **Done.** Checked on the live link on 26 Dec 2026: `test:predict` passed, and [a full download](#download-sizes) had all 22,140 balls, none missing or repeated, while live balls kept arriving. On 25 Dec, `sandbox` played one match of 245 balls, all in order, while `demo` carried on. Scores are [calibrated](#how-the-simulator-was-calibrated). **Not run:** a full download on Render at full size, 241,920 balls (SPEC section 8) |
| Replay (SPEC 3.6) | **Done.** [How it works](#how-replay-works). Checked on the live link on 26 Dec 2026: a replay at 10x, both commentary labels, the live score and Back to Live. The list of finished matches was [checked there on 27 Dec](#last-check-of-the-live-link) |
| Player figures (SPEC 3.12) | **Done.** [How they work](#player-figures). [Checked on the live link](#last-check-of-the-live-link) on 27 Dec 2026, also offline |
| M3 Realtime and reconnect | **Done, with a known limit:** close codes 4400, 4404 and 1001 [don't reach clients on Render](#earlier-runs), and no fix has been found. They are our own target, not the brief's. [The load test](#load-test-live-link) passed on the live link again on 27 Dec 2026: 50 clients, 300 s, no ball lost. 50 clients with `since=0` at 1 and 7 days of history [passed locally](#catching-up-over-the-websocket), as SPEC section 8 asks |
| M4 Predictions and leaderboard | **Done.** `test:predict`, and the load test with 50 sign-ups and predictions, passed on the live link on 26 Dec 2026 |
| M5 Fan chat and moderation | **Done, with a known limit:** when Gemini is slow, [some messages are checked by local rules, not AI](#how-chat-is-checked). On the live link on 26 Dec 2026, abuse was always blocked and the sixth message refused. Replies [missed the 2.5 s target](#how-chat-is-checked) in one of the last two runs. That target is our own, not the brief's |
| M6 AI commentary and Ask the match | **Done.** On the live link on 26 Dec 2026, 18,395 of 18,397 balls over an hour old had an AI line (99.99%). The other 2 kept a fallback after 5 rejections. While watched, 95.7% of lines came within 40 s without a backlog ([target 95%](#commentary-on-the-live-link)). In that run Render restarted the server, which stopped play for 85 s, so `test:commentary` failed on the gap between balls. [Ask the match](#how-ask-the-match-works) passed `test:ask` |
| M7 Mobile interface and accessibility | **Done.** [Six views, a scorecard and accessibility checks](#how-the-page-works). Checked on a real phone on the live link on 26 Dec 2026. The scoreboard look came after that, and was checked there only in a desktop browser at 360 px |
| Bonus: offline scorecard | **Done.** [Saved on the device](#how-the-offline-scorecard-works). Checked on a real phone on the live link on 26 Dec 2026 |
| G1 Redis scaling, G2 innings summary | Not in this build. Possible next steps |

## Setup

Needs Node 22.12 or later, 24, or 26 (tested with Node 24.11 on Windows 11) and PostgreSQL on the same computer (tested with 17.12).

1. Create two databases, `krikbuzz_dev` and `krikbuzz_test`. **The tests delete everything in the test one.**
2. Copy `.env.example` to `.env` and put your PostgreSQL password in both URLs. Never commit `.env`.
3. In `.env`, also fill in `JWT_SECRET`, `ADMIN_EMAIL` and `ADMIN_PASSWORD`. The server doesn't start without them. For AI moderation of chat, also fill in `GEMINI_API_KEY`, `GEMINI_RPM`, `GEMINI_TPM` and `GEMINI_RPD`. Without a key, the local rules check the chat alone.
4. The interface tests open Microsoft Edge or Google Chrome, so one of them must be installed. They use no other browser and download none.
5. Run:

```
npm install
npm test
npm run build
npm start
```

Then open http://localhost:3000, in as many tabs as you like. The tables and the first match are created at the first start. Stop the server with Ctrl+C: it finishes the current ball first, and the next start carries on from there. Open pages show "Reconnecting" meanwhile, then catch up by themselves.

If port 3000 is in use, choose another one. In PowerShell:

```powershell
$env:PORT = 3001; npm start
```

To run the load test against a running server, with its address, the number of clients (default 50) and seconds (default 300):

```powershell
npm run test:load -- http://localhost:3000 50 300
```

Add `--signups 50` to create 50 accounts, all together, a quarter of the way through. Add `--predictions` as well to make all of them predict the same over at once. The test then waits for that over to end, and checks every accepted prediction's points against the balls.

To check predictions from start to finish. It creates a fan, predicts the next over, checks the refusals, waits for the over to end, and compares the points, the `over_result` message and the leaderboard with the balls. It takes about a minute and needs no admin login:

```powershell
npm run test:predict -- http://localhost:3000
```

To check accounts and the admin-only endpoint. The admin login of that server comes from `ADMIN_EMAIL` and `ADMIN_PASSWORD`, in the terminal or else in `.env`, and is never printed:

```powershell
npm run test:auth -- http://localhost:3000
```

With `--forged`, it checks only that forged address headers can't get around the login limit, and needs no admin login.

To check chat. Two new fans join: one sends messages, and the other receives them live. It checks that abuse gets 422 and a sixth message 429, that neither reaches anyone, and that sending works again after `Retry-After`. It prints every response time and fails above 2.5 s, which is a target (SPEC 3.10). Its messages stay in the public chat:

```powershell
npm run test:chat -- http://localhost:3000
```

To check the real Gemini, after `npm run build`. It sends 20 sample messages in English, Hindi and Hinglish, without the local word list, and prints each verdict, its time and its tokens. It needs the key and its limits in `.env`, and uses 20 of the day's requests, which a running server doesn't know about:

```powershell
npm run test:moderation
```

To measure how many balls Gemini can write commentary for in one request, after `npm run build`. It uses simulated balls, sends up to 15 requests, and never more than 60 in a day. `-- --confirm 500` sends 20 batches in a row of one size, `-- --sizes 200,500` tries only those sizes, and `-- --recheck` checks the saved replies again without Gemini. Replies and sample lines go to `trial-output/`, which Git ignores:

```powershell
npm run trial:commentary
```

To check commentary, after `npm run build`. It watches the live match, by default for 5 minutes, and reports how many balls got an AI line, a fallback or nothing, how long after the ball, and any line that the checker refuses. It fails on a wrong or repeated line, or more than 3 s between balls. A missed target is reported but isn't a failure:

```powershell
npm run test:commentary -- http://localhost:3000 5
```

To check Ask the match. A new fan asks 6 questions about the live match, and each answer's numbers are compared with a separate count of the balls. It takes a few seconds:

```powershell
npm run test:ask -- http://localhost:3000
```

To check how well the real Gemini understands questions, after `npm run build`. It sends the 30 questions in `scripts/ask-questions.json`, stays within `GEMINI_RPM`, and prints each chosen query, its time and any mistake. It uses at least 30 of the day's requests, which a running server doesn't know about:

```powershell
npm run trial:ask
```

These scripts leave their accounts in the database, with addresses such as `check-…@example.com`, `load-…@example.com`, `predict-…@example.com`, `chat-…@example.com` and `ask-…@example.com`. Accounts that predicted stay on the leaderboard, as `Load 1` or `Predict check`.

To measure full downloads, after `npm run build`. It fills its own schema in the test database, then removes it. 7 days of balls take under a minute. Add a number for more: 1,350,000 need about 3 minutes and 0.6 GB of disk:

```powershell
npm run test:history
```

To measure 50 clients that ask for the whole history over the WebSocket at once, also after `npm run build`. 1 day of balls takes under a minute, and 7 days (`-- 241920`) about 3:

```powershell
npm run test:catch-up
```

### Environment variables

| Variable | Status | Purpose |
|---|---|---|
| `DATABASE_URL` | Required | PostgreSQL connection. Any database that isn't on this computer is reached over TLS, with its certificate checked |
| `DATABASE_CA_CERT` | For Supabase | The database's root certificate, as text |
| `TEST_DATABASE_URL` | Required by `npm test` | A separate local database with `test` in its name |
| `PORT` | Optional | Default 3000 |
| `BALL_INTERVAL_MS` | Optional | Time between balls. Default 2500; the server refuses to start above 3000 |
| `LOG_BALL_TIMING` | Optional | `1` logs one line for each ball with the milliseconds spent on each step: starting `late`, getting a connection (`connect`), `begin`, `lock`, `write`, `commit`, `broadcast`, and `flush` (until the network has taken it for every client) |
| `JWT_SECRET` | Required | Signs login tokens. At least 32 characters. Changing it logs everyone out |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Required | The admin account, created at startup. A changed password replaces the old one at the next start. If a fan already has that email, nothing changes and an error is logged |
| `GEMINI_API_KEY` | For AI | From a Google project with **no billing account**. Without it, chat is checked by the local rules alone, commentary has only automatic lines, and Ask uses keywords |
| `GEMINI_RPM`, `GEMINI_TPM`, `GEMINI_RPD` | With the key | Your limits for requests a minute, input tokens a minute and requests a day, from the Rate limit page in Google AI Studio. With a key, the server refuses to start without them |
| `GEMINI_MODEL` | Optional | Default `gemini-3.5-flash-lite` |
| `COMMENTARY_MAX_BATCH` | With the key | Most balls in one commentary request. Use 500, from the [trial](#commentary-batch-size-trial). With a key, the server refuses to start without it |
| `COMMENTARY_TIMEOUT_MS` | Optional | How long one commentary request may take. Default 90000 |
| `COMMENTARY_WATCHED_GAP_MS` | Optional | Between commentary requests while someone is watching. Default 30000 |
| `COMMENTARY_IDLE_GAP_MS` | Optional | Between commentary requests for all waiting balls. Default 1200000 |

### Deploying on Render

A free web service in Singapore, with these settings:

- **Start command:** `node --max-old-space-size=256 dist/server/index.js`. The limit is on Node's JavaScript heap, in MB. Without one, Node may let garbage build up, and Render stops a server that passes 512 MB.
- **`NODE_OPTIONS` isn't used** for that limit. Render's environment variables also apply to the build, so it could limit the build's memory too.
- **Health check path:** `/api/health`.
- **Environment variables:** the required ones above, `DATABASE_CA_CERT` for Supabase, and the `GEMINI_` ones for AI. Render sets `PORT` itself.

### Backup and restore

Run these on your own computer, once a day and before each deployment:

```powershell
npm run backup
```

It reads the live database, never changes it, and saves to `backups/`. The first backup has everything. Each later one has only the new balls, those that were still waiting for an AI line, and the small tables. `npm run backup -- --full` starts again with everything.

```powershell
npm run restore
```

It checks every file, then loads them into a local database, `krikbuzz_restore`, on the server of `TEST_DATABASE_URL`. **Each restore replaces that database.** It can't restore anywhere else.

```powershell
npm run compare
```

It compares the restored copy with the live database as it was at the last backup. It checks every ball, the score, the leaderboard and all other rows.

- **Setup:** create `.env.backup` with one line, `BACKUP_DATABASE_URL=` and the live database's address. For Supabase, use the session pooler, whose root certificate is already in `supabase-ca.crt`. It is public, not a secret.
- **Keep `backups/` private.** It has emails, password hashes and match seeds. Git ignores it and `.env.backup`, and the commands never print addresses, passwords or rows.
- **If the live database is ever lost:** `npm run restore -- --after-loss` also makes the copy ready to take over. It starts a new match, with `seq` well beyond any ball already sent. **Moving that copy to a new live database is a manual step that hasn't been rehearsed.**

**Rehearsed on 26 Dec 2026** with two real backups of the live database:

| Step | Result | Time |
|---|---|---|
| Backup 1, everything | 23,801 `demo` balls, 245 `sandbox` balls, 0.62 MB | 8.7 s |
| Backup 2, five minutes later | 723 balls, 0.04 MB. 614 were exported again, from the oldest of the 91 balls still waiting for an AI line. None of those lines had arrived yet | 4.0 s |
| Restore both | 23,910 `demo` balls, up to `seq` 23910 | 5.6 s |
| Compare | **Passed:** all 18 checks, including the last score (137/4 after 75 legal balls) and the points of all 54 fans | 5.4 s |

### API

| Endpoint | Returns |
|---|---|
| `GET /api/health` | `{ "status": "ok" }` |
| `POST /api/auth/signup` `{email,password,name}` | 201 `{ token, user }`. Always a fan |
| `POST /api/auth/login` `{email,password}` | 200 `{ token, user }`. After 10 failures in 15 minutes for one email from one address, 429 with `Retry-After` |
| `POST /api/matches/:id/simulate` `{seed,scenario}` | Admin only, body optional. 202 `{ status, matchId }`. Plays one match in `sandbox`; `demo` is always `already_running`. Scenarios: `standard`, `extras`, `all_out`, `tie` |
| `POST /api/matches/:id/predictions` `{innings,over,bucket}` | Login needed. 201 with the prediction. Only the next over is open; otherwise 409 `over_not_open`, or 409 `prediction_exists` for a second pick |
| `GET /api/matches/:id/predictions?matchStartSeq=` | Login needed. The caller's own, newest first: for the current match and the one before, or for the match starting at that `seq` |
| `GET /api/matches/:id/leaderboard?limit=&userId=` | Every fan with a scored prediction, across all matches. With `limit`, the top ones, plus that `userId`'s own row |
| `POST /api/matches/:id/chat` `{text}` | Login needed. 201 with the message, 422 `message_blocked` for abuse, or 429 with `Retry-After` after 5 messages. Text has 1 to 300 characters |
| `GET /api/matches/:id/chat` | The last 50 visible messages, oldest first |
| `POST /api/matches/:id/ask` `{question}` | Login needed. 200 `{ answer, answerSource, refused, asOfSeq }`, also for a refusal, or 429 with `Retry-After` after 10 questions in a minute. A question has 1 to 300 characters |
| `GET /api/matches` | `demo`, then `sandbox` |
| `GET /api/matches/:id/history` | The last 20 finished matches, newest first: both teams and scores, result, venue, end time, and their first and last `seq` |
| `GET /api/matches/:id/balls?since=&limit=` | Every stored ball after `since`, or at most `limit` of them. Without `limit`, responses above about 10 MB compressed are limited to 30 an hour for each address, then 429 with `Retry-After` |
| `/ws?matchId=:id&since=` | WebSocket. Every stored ball after `since`, then live balls. Without `since`, live balls only |

The WebSocket sends `ball` messages, and an `over_result` right after each over's last ball. An `over_result` has no `seq`, and goes only to clients that are already live. A `chat` message has no `seq` either, and goes to every open client. A `commentary` message has `seq`, `commentary` and `commentarySource`: it gives a line to that earlier ball, and says nothing about which ball comes next. The server ignores anything sent to it. It closes with 4400 for an invalid `since`, 4404 for an unknown match and 1001 when the server stops.

## How chat is checked

1. A local word list (`src/server/word-list.ts`) blocks English, Hindi and Hinglish abuse at once, including swear words and simple disguises.
2. Gemini judges the rest, within 2 s. It gets only the text, with emails and phone numbers replaced.
3. If Gemini is late, fails or has no quota left, the local rules decide. That is **not** AI moderation, so the message is stored as `local` instead of `ai`.

Chat may use 35% of `GEMINI_RPD`. To see who decided, in the database:

```sql
SELECT status, moderated_by, count(*) FROM chat_messages GROUP BY 1, 2;
```

Google's request format was taken from its [documentation](https://ai.google.dev/api/generate-content) on 26 Dec 2026. With the real `gemini-3.5-flash-lite`, `test:moderation` passed the same day from a home computer: 20 of 20 verdicts as expected, all within 2 s (median 943 ms, slowest 1416 ms), about 295 tokens each. In an earlier run of 7 messages, one took 1935 ms, so some may miss the 2 s limit.

**A slow Gemini means that some messages are checked by local rules, not AI.** That was 1 of 10 clean messages in the live checks at 12:36 and 12:41, 0 of 5 at 14:46, 1 of 5 at 20:26 and 3 of 5 at 20:29, and 13 of 40 in a local measurement, both on 26 Dec 2026. The share depends on how fast Gemini is at the time.

| Live check with `test:chat` (IST) | Clean messages | Response times | Over 2 s |
|---|---|---|---|
| About 12:10, while the commentary worker was catching up | 5 | 2.2 to 2.4 s | 5 |
| 12:36 and 12:41, nothing else running from this computer | 10 | 0.8 to 2.1 s | 1 |
| 14:46, after Ask the match was deployed, no backlog | 5 | 0.8 to 1.2 s | 0 |
| 20:26, after backups were added: **missed the 2.5 s target** | 5 | 1.2 to 2.9 s | 2 |
| 20:29 | 5 | 0.9 to 2.4 s | 2 |

**2.5 s is a target.** If replies miss it, that is reported here, and Gemini keeps its 2 s, because a shorter wait would mean less AI moderation. In every run, abuse was blocked and the sixth message refused. For the two runs from 20:26, the database shows who decided: AI checked 4 of 5 clean messages, then 2 of 5. For the earlier runs, that is worked out from the times. `test:chat` still ends with FAIL when only the target is missed.

To see whether large commentary batches slow chat down, 40 clean messages were sent to the real Gemini from a home computer, half of them during a request for 500 balls:

| 10 messages each | Median | Slowest | Over 2 s |
|---|---|---|---|
| Round 1, chat alone | 1.60 s | 4.27 s | 3 |
| Round 1, during a batch | 1.61 s | 2.27 s | 3 |
| Round 2, chat alone | 1.15 s | 2.43 s | 4 |
| Round 2, during a batch | 1.33 s | 2.27 s | 3 |

**Batches made no clear difference,** so the worker wasn't changed. Google also answered 503 to two of the messages and one of the two batches, so Gemini itself was probably overloaded. This was a small sample with one batch at a time. It doesn't rule out an effect from many batches in a row, as in the first live check.

## How commentary is written

1. A ball is saved and sent without a line. It never waits for one.
2. A background worker sends waiting balls to Gemini, up to 500 in one request: every 30 s for the current match while someone is watching, and every 20 minutes for everything.
3. Each line is checked against its own ball. A wrong or missing one is asked for again, up to 5 times.
4. A watched ball without a line after 45 s, or with two rejected ones, gets a plain line built from its facts. It is stored as `fallback` and shown as "Automatic", never as AI. An AI line replaces it later.

The targets are an AI line within 40 s for 95% of balls while watched, and within about 25 minutes otherwise. On the live link on 26 Dec 2026, the first was missed during a backlog (83.0%) and met without one (95.7%) ([below](#commentary-on-the-live-link)). The second hasn't been measured.

Commentary may use 50% of `GEMINI_RPD`. With 500 a day, that is 72 scheduled requests, 128 while someone watches (about 64 minutes a day) and 50 for retries. To see where lines came from, and today's requests:

```sql
SELECT commentary_source, count(*) FROM balls GROUP BY 1;
SELECT * FROM ai_usage ORDER BY day DESC, part;
```

A server on your computer with the same key uses the same Google quota as the live one, but each counts only its own requests. Leave `GEMINI_API_KEY` empty locally unless you need it.

## How Ask the match works

1. Gemini gets the question, with emails and phone numbers replaced, and the names of the current match's teams and players. Within 4 s it picks one of 8 queries, or none: score, run rate, target, top scorer, best bowler, last wicket, a player's figures, or the runs in an over.
2. The server checks that pick against the question's own words, counts the answer from the stored balls, and writes it with a template. Gemini never supplies a number or a sentence.
3. If Gemini is late, fails or has no quota left, keywords pick the query. They answer only if they know every word of the question. The page then shows "Automatic" instead of "AI understood".
4. Anything else is refused, with examples of what can be asked.

Ask may use 15% of `GEMINI_RPD`: 75 questions a day with 500. After that, keywords alone answer until midnight Pacific time. Questions are never stored or logged.

**With the real `gemini-3.5-flash-lite`,** from a home computer on 26 Dec 2026, `trial:ask` got 29 of 30 questions as wanted, and none answered the wrong thing. The other got HTTP 503 twice, so keywords would have been used. Replies took 0.9 s (median) and 3.0 s at most. An earlier run, stopped after 15 questions, wrongly refused "What was the score in the first innings?", so the instructions were reworded. 

**On the live link, `test:ask` passed** twice on 26 Dec 2026. At 20:29 IST, all 6 answers were right, in 1.2 to 4.2 s (limit 5 s). Gemini understood 5 of the questions, and keywords the other. Details of the first run, at 14:46 IST: Five answers matched a separate count of the balls, including a tie for top scorer, and "Who will win?" was refused. Gemini understood all 6 questions, in 0.67 to 1.19 s (limit 5 s). `trial:ask` calls Gemini directly, so it has no live version.

## How the page works

It looks like an old manual cricket scoreboard: a green board with black number tiles.

Six tabs stay on screen: **Live, Replay, Scorecard, Predict, Chat** and **Ask**. A bar with the live score stays under them. On Live, it appears only once the board has scrolled away. Wide screens have two columns.

- **The board, in Live and Replay:** the batting team, total, wickets and overs, then both batters, each with runs, balls, fours, sixes and strike rate, and "on strike" for who faces next. The last four tiles are the target, runs to win, balls left and last out in a chase, and the extras, balls left, partnership and last out in the first innings. "Last out" is the runs of the last batter out.
- **Under the board on Live:** the run rates and partnership, this over ball by ball, a one-tap prediction for the next over, commentary, and the match summary. Each figure is shown once. Replay has the same without the prediction.

- **Switching** keeps the live connection, everything loaded, and anything typed. A replay pauses while another view is open.
- **Addresses:** `#live`, `#replay`, `#scorecard`, `#predict`, `#chat` and `#ask` open that view, and Back returns to the last one.
- **Match summary:** what the board leaves out: the current and previous bowler, the last wicket, the last 5 overs, and the balls before this over from the last 12. It covers the current innings only, and is worked out in the browser from the balls. Who faces next comes from `endsAfter` in `src/shared/scoreboard.ts`, which the simulator also uses.
- **Maidens (M):** completed overs with no runs against the bowler. Byes and leg-byes don't spoil one, but wides and no-balls do.
- **Scorecard:** both innings of the current match, worked out in the browser from its balls. A batter appears with their first ball at the crease, so not in the moment after a wicket.
- **Commentary:** a ball shows its plain description until its line arrives, marked "AI" or "Automatic".
- **Screen readers** read the score as "131 for 1", not as separate tiles. They hear wickets, results and connection changes, not every ball. Messages are also read out while the Chat view is open.
- **Look:** light or dark follows the device. The tiles use Bebas Neue, kept in `src/web/fonts` with its licence, so nothing is loaded from another site. Everything else uses the device's own font. There are no animations, so reduced motion needs no setting.
- **Errors** are tried again automatically, and have a "Try again" button. While the connection is lost, "Reconnecting…" shows by the score in every view.

`tests/summary.test.ts` compares the summary with a separate count after every ball of 200 simulated matches. `tests/interface.test.ts` checks all of this in a real browser. It runs axe on every view, at 360 px and 1280 px, in light and dark, logged in and out. It also covers the list of matches and the player panel, by keyboard. It checks the longest names at 360 px, in both innings and between them. It repeats that check in Live and Replay with a font 10% wider than the device's own. A name that still doesn't fit is cut short with "…" on screen only.

### Player figures

On Live and Scorecard, choose a player's name to see their figures for that match. Escape or **Close** goes back to the name.

- **Batting:** runs, balls, 4s, 6s, strike rate, dot balls, how out, and runs by over.
- **Bowling:** overs, maidens, runs, wickets, economy, dot balls, wides, no-balls, and runs by over.
- The page works them out from the balls it already has, so they need no request and work offline.
- A **dot ball** for a batter is a ball faced with no run off the bat. For a bowler, it is a legal ball with no run against them. Byes and leg-byes count against neither.

## How the offline scorecard works

Open the site once, and the scorecard can be opened again without a connection. The site can also be installed from the browser's menu.

- **Saved on the device:** the balls and details of the current match and of the last finished one. The current match is saved at most once every 3 s, so the last ball or two can be missing. Anything older is deleted.
- **Offline, or while the server wakes up,** Live and Scorecard show the saved match, marked "Offline: saved at 14:32", with the date if that wasn't today. It is never called live.
- **Two scorecards:** "Current match" and "Last finished match", online too. If the device didn't follow the last finished match, the page downloads it once.
- **Replay, Predict, Chat and Ask** say that they need a connection. Typed text stays while the page is open. Nothing is sent later by itself.
- **When the connection returns,** the page goes live without a refresh.
- **If the browser blocks storage or has no room,** the live site works as before, and never says that something was saved.
- **Not saved for offline use:** logins, chat and predictions. The cache for the page holds only the app's own files.

**A slow server:** the page always comes from the network first. If that takes over 4 s, the copy on the device opens instead, so right after a deployment a very slow connection can show the old version once.

`tests/offline.test.ts` checks this in a real browser, with the production build. The scorecard must match the server's after an offline reload. It also covers a server that is still waking up, an update, blocked and full storage, what is in the caches, and axe on every view.

## How Replay works

Choose the **Replay** tab. The current match plays again from its first ball, and the live score stays pinned at the top.

- **Choose a match** opens a list with the current match first, then the last 20 finished ones. It loads only the chosen match's balls, at most 300 in a request. The list loads when it is opened, and again after another match has finished.
- **Controls:** play, pause, speed (1x, 2x, 5x, 10x), and a jump to the first ball of any over bowled so far. 1x is one ball every 2.5 s, as live.
- **Live balls** join the end of the current match. The replay stops at the last ball and says so.
- **Earlier match** goes one match further back each time, beyond those 20 too, as far as the very first. It asks for at most 300 balls at a time, and one request is normally enough for a match.
- **Live** shows the latest ball at once, because the live connection never closed. Coming back to Replay goes on from the same ball.
- **Current match** appears during an earlier match, and starts the current one from its first ball.
- Balls in a replay aren't announced to screen readers. Loading, errors and the end are.

## How the simulator was calibrated

`scripts/calibrate.mjs` reads Cricsheet's IPL files and writes `src/server/calibration.ts`. It used **210 of the 219 matches of the 2024, 2025 and 2026 seasons**. Super overs, no-results, DLS and other shortened matches are left out. The table has the outcomes for each phase, dismissal types, runs from byes, and adjustments for batting type, bowling type, wickets in hand and required run rate.

The average innings, from 1,000 simulated matches with fixed seeds:

| Figure | Cricsheet | Simulated | Difference (limit 10%) |
|---|---|---|---|
| Total | 185.6 | 180.8 | -2.6% |
| Wickets | 6.07 | 6.01 | -1.0% |
| Boundaries | 24.95 | 24.31 | -2.6% |
| Extras (runs) | 8.90 | 8.33 | -6.4% |

How rare deliveries are counted is written at the top of the table's file. `npm test` repeats this comparison and needs no download.

To make the table again, unpack [ipl_json.zip](https://cricsheet.org/downloads/ipl_json.zip) into `cricsheet-data/ipl_json`, which Git ignores. Newer files may change the seasons used. Then:

```powershell
npm run calibrate
```

To see the comparison, for each innings too:

```powershell
npm run build; npm run calibrate:check
```

## Commentary on the live link

**Result: every ball judged got an AI line. Without a backlog, the 40 s target was just met, but Render stopped the server during that run, so the test failed on the gap between balls.** Both runs were on 26 Dec 2026 against https://krikbuzz-live-z1it.onrender.com, with `test:commentary` for 15 minutes. Balls of the last 60 s aren't judged.

| Check | Run 1, 12:10 IST, during a backlog | Run 2, 14:46 IST, no backlog | Target or limit |
|---|---|---|---|
| Balls received / judged | 359 / 335 | 326 / 302 | |
| AI line within 40 s of the ball | **83.0%: missed** | 95.7%: met | 95% (target) |
| With an AI line at the end | 335 of 335 | 302 of 302 | |
| AI line after the ball: median, 95%, maximum | 25.2, 56.2, 86.1 s | 16.4, 37.5, 103.5 s | |
| Wrong or repeated lines | 0 | 0 | 0 |
| Longest gap between balls | 2.9 s | **85.4 s: failed** | 3 s |
| Lost connections | not recorded here | 8 | |

**Run 2: why play stopped.** Render's log shows that it told the server to stop at 14:47:35 IST, one minute into the run and about three minutes after the deployment. A new one started at 14:48:55, and the next ball came at 14:48:59. There was no crash, no error in our log and no event in Render's list, and two clients were connected. Free services may be restarted at any time, so that is the likely cause, but Render gave no reason. No ball was lost: `seq` went from 18969 to 18970. The 8 lost connections were probably the test retrying meanwhile.

The gap also means that about 34 fewer balls were bowled. Lines for the balls bowled just before it were probably late for the same reason. Just before run 2, 981 of the last 1,000 balls had an AI line. Google answered 503 to two requests in the last minutes of the run. The run wasn't repeated.

**Coverage since the reset: 100%.** On 27 Dec 2026 at 13:28 IST, all 3,934 live balls over an hour old had an AI line.

**Coverage before the reset: 99.99%.** On 26 Dec 2026, 18,395 of the 18,397 live balls over an hour old had an AI line. The other 2 kept a fallback after Gemini's line was rejected 5 times. The goal in SPEC 3.11 is at least 99% within 24 hours.

### Run 1 in detail

It ran for 15 minutes, received 359 balls and judged 335.

| Check | Result | Target or limit |
|---|---|---|
| AI line within 40 s of the ball | **83.0%: missed** | 95% (target) |
| With an AI line at the end | 335 of 335 | |
| With only a fallback at the end | 0 | |
| With no line at the end | 0 | |
| AI line after the ball | median 25.2 s, 95% 56.2 s, maximum 86.1 s | |
| Fallback after the ball, where one came first | median 47.4 s, maximum 49.9 s | Due after 45 s |
| Wrong or repeated lines | 0 | 0 |
| Longest gap between balls | 2.9 s | 3 s |

- **Likely cause of the late lines, not confirmed:** some balls needed a second 30 s round, because a line was rejected or a request was slow or failed. The server's log lines "Gemini gave no answer" would show which.
- The worker was also catching up with old balls. In the first 11 minutes it sent AI lines for about 11,000 of them, so this wasn't a normal quarter of an hour. That may have added to the delay.
- Just before, the page was watched for 3 minutes: 75 balls, 2.3 to 2.7 s apart, with AI lines appearing under them. 5 balls showed an "Automatic" line first.
- `test:predict` and `test:chat` passed as well. Clean chat messages took 2.2 to 2.4 s, against a limit of 2.5 s and 1.0 to 1.3 s earlier that day. Gemini probably missed its 2 s limit, so that the local rules decided ([more](#how-chat-is-checked)).

## Commentary batch size trial

**Result: 500 balls in a request.** Measured on 26 Dec 2026 with the real `gemini-3.5-flash-lite` and simulated balls, from a home computer. A size must finish within 45 s every time, have at least 95% of its lines accepted, and fit the token limits.

| Balls in a request | Batches | Slowest | Input tokens | Output tokens | Missing lines | Accepted (worst batch) | Meets the rules |
|---|---|---|---|---|---|---|---|
| 50 | 3 | 3.4 s | 1,900 | 1,400 | 0 | 100% (100%) | Yes |
| 100 | 3 | 6.0 s | 3,400 | 2,800 | 0 | 99.7% (99.0%) | Yes |
| 200 | 6 | 9.4 s | 6,500 | 5,500 | 0 | 99.2% (98.0%) | Yes |
| 500, first three | 3 | 24.1 s | 15,700 | 14,500 | 0 | 96.6% (94.0%) | Yes |
| **500, then 20 in a row** | 20 | 28.1 s | 15,900 | 14,500 | 0 | 98.7% (95.0%) | **Yes: chosen** |
| 1,000, first three | 3 | 43.6 s | 30,900 | 28,400 | 0 | 98.9% (97.6%) | Yes |
| 1,000, then 20 in a row | 19 | **48.6 s** | 31,000 | 28,900 | 0 | 99.2% (96.9%) | **No: 3 took over 45 s** |

- The twentieth batch of 1,000 got HTTP 503 from Google twice, a minute apart, so it has no lines.
- **These figures come after tuning.** The first three versions of the request had only 69%, 89% and 87% accepted at 50 balls, because Gemini repeated lines and named the wrong batter. The shares above were worked out again with the final checker, which was corrected during the trial for rejecting true lines. Those mistakes had made the first live run at 200 fail, and in the 20 batches of 500 they had held the share at 96.4%, with one batch at 52%.
- Most lines still rejected name the wrong batter. That is Gemini's mistake, and it comes in runs of neighbouring balls.
- About 34,800 accepted lines were reduced to about 750 sentence patterns by a separate script, and read. None was false. The lines are plain and alike, because the checker allows only words known to be safe.

## Last check of the live link

**Passed** on 27 Dec 2026 from 13:21 to 13:28 IST, after the last code change (`385737d`) was deployed. The checks ran one after another, logged out, and created no accounts or messages.

| Check | Result |
|---|---|
| `GET /api/matches/demo/history` | 200, with the last 20 finished matches. Teams, scores, results and end times agree with a separate count of their balls, 20 of 20. No field has a seed or cycle number |
| Six views in Edge at 360 px | All load, with no axe problem, sideways scrolling or page error |
| Live balls in the browser | 16 in a row, at most 2.8 s apart |
| Player panel on Live and Scorecard | Opens, no axe problem, and Escape returns to the name |
| An earlier match in Replay | Chosen from the list: one request, for exactly its 191 balls. Its last over was played to the stored result and score |
| Offline, then online | After a reload without a connection, Live and Scorecard showed the saved match, and a player panel opened. The page then went live by itself |
| Load test, 50 clients for 300 s | [Passed](#load-test-live-link) |

**Not checked this time:** anything that needs a login (predicting, chatting, asking), and a real phone.

## Load test (live link)

**Latest run: passed.** On 27 Dec 2026 at 13:23 IST, with the last code change deployed, 50 clients watched the live link for 300 s (119 balls, `seq` 5246 to 5364), without sign-ups. 10 were cut off and reconnected. No other check was running.

| Check | Result | Limit |
|---|---|---|
| Missing, repeated or out-of-order balls | 0 | 0 |
| First to last client receiving a ball | median 5 ms, 95% 44 ms, maximum 288 ms | 1 s |
| Received after `emittedAt` | median -23 ms, maximum 279 ms | Warning above 1 s (median) |
| Longest gap between balls | 2.87 s | 3 s |
| Other lost connections | 0 | |

A negative delay means that the two clocks differ, so that row says little about speed.

### Earlier runs

**26 Dec 2026, 20:30 IST: passed.** With the shared catch-up history deployed, with the shared catch-up history deployed, 50 clients watched the live link for 300 s (119 balls, `seq` 24069 to 24187). 10 were cut off and reconnected. No other check was running.

| Check | Result | Limit |
|---|---|---|
| Missing, repeated or out-of-order balls | 0 | 0 |
| First to last client receiving a ball | median 6 ms, 95% 21 ms, maximum 275 ms | 1 s |
| Received after `emittedAt` | median -171 ms, maximum 135 ms | Warning above 1 s (median) |
| Longest gap between balls | 2.94 s | 3 s |
| Other lost connections | 0 | |

A negative delay means that the two clocks differ, so that row says nothing about speed here.

**26 Dec 2026, 18:38 IST: passed,** with the compressed history deployed. 119 balls, none missing or repeated, at most 326 ms from first to last client, and at most 2.72 s between balls.

**24 Dec 2026, the first four runs:**

Two of four runs broke one limit each, a different one each time. The other two passed. No ball was ever lost. Measured on 24 Dec 2026 (UTC) against https://krikbuzz-live-z1it.onrender.com, from one home computer. In each run, 50 clients watched for about 5 minutes, and 10 of them were cut off at random and reconnected with their last `seq`.

| Check | Run 1 (300 s, 119 balls) | Run 2 (290 s, 115 balls) | Run 3 (300 s, 119 balls) | Run 4 (300 s, 120 balls) | Limit |
|---|---|---|---|---|---|
| Missing, repeated or out-of-order balls | 0 | 0 | 0 | 0 | 0 |
| First to last client receiving a ball, median | 7 ms | 11 ms | 5 ms | 9 ms | |
| The same, maximum | **2431 ms: failed** | 187 ms | 559 ms | 122 ms | 1 s |
| Received after `emittedAt`, median | 618 ms | 606 ms | 639 ms | 100 ms | Warning above 1 s |
| The same, maximum | 3034 ms | 795 ms | 1303 ms | 310 ms | |
| Longest gap between balls | 2.79 s | 2.67 s | **3.20 s: failed** | 2.66 s | 3 s |

- Other checks were running against the server during run 1. Run 3 was the official script with nothing else running. Runs 2 and 4 used a copy with the same limits that also recorded when each ball arrived, plus a few connections to time the network.
- In run 3 the server created the balls on time: the longest gap between stored `emittedAt` times was 2.63 s. The rest of the delay came from saving a ball or from the network; runs 1 to 3 couldn't tell which.
- Run 4 had `LOG_BALL_TIMING` on. **The delay in that run came from the network, not the server or Supabase.** For 118 of 120 balls, every step on the server took under 10 ms. Typically the write took 6 ms, the commit 4 ms and the broadcast 2 ms. The slowest steps were a 15 ms wait for the lock and a 14 ms write. Balls still reached the clients 40 to 275 ms after `emittedAt`, and the slowest arrivals had normal server times. Runs 1 and 3 probably failed for the same reason, but they weren't timed.
- The typical delay fell from about 600 ms to 100 ms between runs with a similar network round trip, so most of the earlier figure was probably a difference between the two clocks.
- About 3.5 minutes into run 4, all 50 clients lost their connections at once and caught up by themselves. The server didn't restart or notice: it counted the dead connections as live for more than a minute and a half. The break was in the network, on either side of Render's proxy; which side isn't known.
- The server used about 3% of its CPU allowance and at most 60 MB of memory, so it wasn't overloaded. On 27 Dec, with every feature deployed, Render showed at most 96 MB of its 512 MB.
- If many clients connect while the free server is asleep, Render may refuse them with 429 for a few minutes. Open the page and wait for the score before testing.

**With 50 sign-ups: passed.** On 25 Dec 2026, 50 clients watched the live link for 300 s (119 balls), and 50 accounts were created all together during the run. 10 clients were cut off and reconnected.

| Check | Result | Limit |
|---|---|---|
| Missing, repeated or out-of-order balls | 0 | 0 |
| First to last client receiving a ball | median 14 ms, 95% 33 ms, maximum 244 ms | 1 s |
| Longest gap between balls | 2.75 s | 3 s |
| Accounts created | 50 of 50; median wait 3.7 s, longest 6.1 s | All |

Passwords are hashed one at a time, so sign-ups that arrive together wait for each other. The delay after `emittedAt` came out negative (median -110 ms), so the two clocks differed and that figure means nothing here.

**With 50 sign-ups and predictions: passed.** On 26 Dec 2026, 50 clients watched the live link for 300 s (119 balls). 50 accounts were created all together, and then all 50 predicted the same over at once. 10 clients were cut off and reconnected.

| Check | Result | Limit |
|---|---|---|
| Missing, repeated or out-of-order balls | 0 | 0 |
| First to last client receiving a ball | median 10 ms, 95% 28 ms, maximum 194 ms | 1 s |
| Received after `emittedAt` | median 863 ms, 95% 1034 ms, maximum 1189 ms | Warning if the median is above 1 s |
| Longest gap between balls | 2.85 s | 3 s |
| Accounts created | 50 of 50; median wait 3.4 s, longest 5.7 s | All |
| Predictions | 50 of 50 accepted; median reply 620 ms, slowest 937 ms | No failures |
| Accepted predictions scored correctly | 50 of 50 | All |

"Received after `emittedAt`" includes any difference between the two clocks, which wasn't measured.

**With chat deployed: passed.** On 26 Dec 2026, 50 clients watched the live link for 300 s (119 balls), and 10 of them were cut off and reconnected. Nobody was chatting during this run.

| Check | Result | Limit |
|---|---|---|
| Missing, repeated or out-of-order balls | 0 | 0 |
| First to last client receiving a ball | median 6 ms, 95% 86 ms, maximum 361 ms | 1 s |
| Received after `emittedAt` | median 317 ms, 95% 523 ms, maximum 647 ms | Warning if the median is above 1 s |
| Longest gap between balls | 2.83 s | 3 s |

Just before it, `test:chat` passed on the live link. Messages checked by Gemini took 1.0 to 1.3 s, against a limit of 2.5 s, and the first reached the other fan 1.3 s after it was sent. The database showed all 5 clean messages as `visible` and `ai`, and the abusive one as `blocked` and `local`. Many fans chatting at once has been tested only locally, with a stand-in for Gemini.

**With commentary deployed: passed.** On 26 Dec 2026, 50 clients watched the live link for 300 s (119 balls), and 10 of them were cut off and reconnected. There were no sign-ups.

| Check | Result | Limit |
|---|---|---|
| Missing, repeated or out-of-order balls | 0 | 0 |
| First to last client receiving a ball | median 12 ms, 95% 30 ms, maximum 312 ms | 1 s |
| Received after `emittedAt` | median 485 ms, 95% 592 ms, maximum 788 ms | Warning if the median is above 1 s |
| Longest gap between balls | 2.68 s | 3 s |

**With Ask the match deployed: passed.** On 26 Dec 2026 at 15:01 IST, 50 clients watched the live link for 300 s (119 balls). 10 were cut off and reconnected. It started seconds after commentary run 2, when balls had been steady for 12 minutes.

| Check | Result | Limit |
|---|---|---|
| Missing, repeated or out-of-order balls | 0 | 0 |
| First to last client receiving a ball | median 6 ms, 95% 51 ms, maximum 419 ms | 1 s |
| Received after `emittedAt` | median 676 ms, maximum 1038 ms | Warning above 1 s (median) |
| Longest gap between balls | 2.77 s | 3 s |
| Other lost connections | 0 | |

Google answered 503 to 6 commentary requests during this run. Balls stayed on time.

**Close codes don't work on the live link.** Clients that should get 4400 or 4404 see an open, silent connection for about 20 s, then 1006. The same build sends the codes correctly on a local computer. What was tested on 24 Dec 2026:

- **Not timing.** Waiting 250 ms before closing didn't help: 0 of 120 connections got their code, so that wait was removed. The server's own 1009 code, for an oversized message, is lost as well, even 8 s into a working connection.
- **Not the client.** A raw connection, the `ws` library and a real browser all got no code.
- **Probably not Cloudflare,** which carries Render's traffic: another service behind Cloudflare (Discord's gateway) delivered its own 4002 to the same computer.
- **Probably Render's proxy.** After the server has closed, something still answers pings, which the server itself doesn't do. It ends the connection about 20 s later.

This isn't confirmed by Render, and no setting or server change that fixes it has been found.

**1001 is lost too.** When a deployment stopped the old server, three connected clients got no close code. They were silent for about 11 s, then got 1006, reconnected and caught up with nothing missing or repeated. Open pages therefore stand still for 10 to 15 s after a deployment.

`/api/health`, `/api/matches` and `/api/matches/demo/balls` all work.

## Load test (local)

**Local result only.** Measured on 24 Dec 2026 with the server, PostgreSQL and all clients on one Windows 11 computer. It says nothing about the free server or a real network.

50 clients for 5 minutes, 120 balls. 10 clients were cut off at random and reconnected with their last `seq`.

| Check | Result | Limit |
|---|---|---|
| Missing, repeated or out-of-order balls | 0 | 0 |
| First to last client receiving a ball | median 1 ms, 95% 2 ms, maximum 65 ms | 1 s |
| Received after `emittedAt` | median 5 ms, 95% 7 ms, maximum 69 ms | Warning if the median is above 1 s |
| Longest gap between balls | 2.54 s | 3 s |

A shorter run on 25 Dec 2026 also created 50 accounts, all together. 50 clients for 60 s, 23 balls: none missing, repeated or out of order, at most 2 ms between the first and last client, and a longest gap of 2.52 s. The accounts took 0.56 s in all, so this computer says little about the free server, which has 0.1 CPU.

Another 60 s run on 25 Dec 2026 added predictions: 50 clients, 24 balls, none missing, repeated or out of order, at most 6 ms between the first and last client, and a longest gap of 2.56 s. All 50 new accounts predicted the same over together. All 50 were accepted, in 62 ms (median) to 110 ms, and all were scored correctly.

On 26 Dec 2026, a 60 s run with `test:chat`, `test:predict` and `test:auth` running beside it also passed: 50 clients, 24 balls, none missing, repeated or out of order, at most 3 ms between the first and last client, and a longest gap of 2.54 s. All 50 predictions were accepted and scored correctly. `test:chat` passed too, with a slowest response of 27 ms, but without a Gemini key.

Balls received while catching up after a reconnect aren't timed. "Received after `emittedAt`" compares two clocks, so against a server on another computer it includes any difference between them. With fewer than 20 clients, half are cut off instead of 10.

## Download sizes

What the server sends, in bytes, before and after compression was added on 26 Dec 2026:

| Response | Before | After | Times smaller |
|---|---|---|---|
| Full history, 241,920 balls (7 days) | 134,414,666 | 13,275,991 | 10.1 |
| Current match, 154 balls | 70,618 | 3,962 | 17.8 |
| Leaderboard for the page: 53 fans before, the top 20 after | 5,918 | 654 | 9.0 |
| Chat, the page's first load | 4,587 | 652 | 7.0 |
| JavaScript | 257,705 | 69,345 (gzip: 79,812) | 3.7 |
| CSS | 7,425 | 2,026 (gzip: 2,364) | 3.7 |

The page has grown since. In the build of 27 Dec, JavaScript is 278,928 bytes (74,494 compressed), CSS 14,402 (3,552), and the tiles' font 12,948.

The first row of the table was measured by `npm run test:history`, with commentary made of random words, which shrinks less than real lines. The next three are live responses, compressed here with the same code settings.

**Visitors already got compressed responses before this**, because Cloudflare, in front of Render, compresses them. So the saving is between Render and Cloudflare. Whether Render counts bytes before or after that isn't known.

**On the live link: passed.** On 26 Dec 2026 at 18:38 IST, one full download of `/api/matches/demo/balls`:

| Check | Result | Limit |
|---|---|---|
| Balls | 22,140, `seq` 1 to 22140, none missing or repeated | None missing or repeated |
| Format | One valid gzip stream, with the right length and checksum | |
| Size received | 680,683 bytes, for 11,269,071 uncompressed: 16.6 times smaller, 31 bytes a ball | |
| Time | 4.8 s, first bytes after 0.8 s | |
| Longest gap between live balls meanwhile | 2.61 s | 3 s |

That is about a tenth of the 241,920 balls in SPEC section 8, so the check at full size on Render is still **Not run**.

**The history expected by 31 Jan, on this PC:** 1,350,000 balls, measured on 26 Dec 2026 while 50 clients followed a match with a ball every 0.5 s. Node's heap was limited to 256 MB, as on Render.

| Download | Size | Time | Slowest live ball | Server CPU | Highest memory so far |
|---|---|---|---|---|---|
| None | | | 9 ms | 0.08 s | 153 MB |
| Two at once after a restart, gzip | 74.1 MB each | 18.8 s | 12 ms | 18.0 s | 331 MB |
| Two at once, one started later, gzip | 74.1 MB each | 17.8 s | 10 ms | 17.5 s | 338 MB |
| One without gzip | 750.9 MB | 20.2 s | 16 ms | 23.3 s | 338 MB |
| 17 clients that stop reading | | | 14 ms | 5.3 s | 338 MB |

- **The random words made this harder than real lines:** 55 bytes a ball compressed, not about 30. So the blocks didn't fit in the 48 MB that is kept, and every download had to make them again. Real ones should fit.
- **What uses the memory,** in the server alone, at 337 MB: JavaScript heap 185 MB, of which only 42 MB is still in use after a collection; buffers 63 MB, mostly the kept blocks; other parts of Node 89 MB.
- **The 415 MB measured first,** with 241,920 balls, didn't include the test's own clients either. In a repeat it came to 396 MB, of which about 250 MB was heap that Node hadn't collected, because nothing told it to hurry.
- **A slow query was found this way.** At the end of each over the server read every ball ever stored, which held up the ball by 0.9 s at this size. It now reads only the current match's.
- **Nothing of this size has been run on Render,** which has 0.1 CPU: 18 s of CPU would take about 3 minutes there, or more if that CPU is slower.

## Catching up over the WebSocket

**Local result only,** on 26 Dec 2026, with `npm run test:catch-up`: 50 clients asked for everything at once with `since=0`, while 50 others followed the match, with a ball every 0.5 s. Node's heap was limited to 256 MB.

| Check | 34,560 balls (1 day) | 241,920 balls (7 days) | Limit |
|---|---|---|---|
| Missing, repeated or out-of-order balls | 0 | 0 | 0 |
| Times each ball was read from the database | 1 | 1 | |
| Slowest live ball for the 50 followers | 54 ms | 69 ms | 1 s |
| Highest server memory | 216 MB | 233 MB | 400 MB |
| Time for all 50 to catch up | 17.4 s | 120.7 s | |
| Server CPU | 17.3 s | 120.0 s | |
| Sent in all | 0.96 GB | 6.71 GB | |

**Not run on Render.** With 0.1 CPU it would take at least ten times as long, and one 7-day run would send more than a month's 5 GB.

## Visitor addresses

The login limit needs the visitor's real address. Checked on 25 Dec 2026:

- Render's reference documentation doesn't say how `X-Forwarded-For` is built. Its [PocketBase guide](https://render.com/articles/host-pocketbase-on-render) does: a visitor's own value is kept in that header, while `CF-Connecting-IP` is set by the proxy, and a request that brings its own is refused with 403.
- The live link agreed: requests with a forged `CF-Connecting-IP` got 403.

So on Render the server uses only `CF-Connecting-IP`. Elsewhere it ignores every such header and uses the connection's own address. The addresses of one IPv6 /64 count as one. On the live link, 11 failed logins for one email, each with a different forged `X-Forwarded-For`, gave ten 401s and then 429. Forged `CF-Connecting-IP`, `True-Client-IP`, `X-Real-IP` and `Forwarded` headers didn't get another try. The same email then got the normal 401 from a phone on mobile data, while the first computer was still getting 429.

## Measured storage

Measured locally on 24 Dec 2026 with PostgreSQL 17.12 and `pg_total_relation_size('balls')`, after 34,560 simulated balls (one day at one ball every 2.5 s, 144 finished matches). The last column multiplies by the 1.35 million balls estimated by 31 Jan.

| `balls`, including its indexes | Total | Per ball | By 31 Jan |
|---|---|---|---|
| As stored now, without commentary | 6.9 MB | 200 bytes | about 270 MB |
| With a 100-character line on every ball, compacted | 9.5 MB | 274 bytes | about 371 MB |
| The same, straight after adding every line in one update | 16.3 MB | 472 bytes | about 637 MB |

The commentary lines were filler text. The third row is a worst case, because one update rewrote every row at once. `match_cycles` and `matches` took 0.16 MB together.

**Measured again on 26 Dec 2026 with the real worker's queries:** 34,560 balls, lines of 55 characters (the average in the trial), 5% of them rejected, and `VACUUM` run whenever PostgreSQL's autovacuum would by default.

| How the lines were saved | Per ball | By 31 Jan |
|---|---|---|
| In batches of 480, nobody watching | 312 bytes | about 421 MB |
| In batches of 12, always watched | 246 bytes | about 332 MB |

Each ball's row is written again when it is reserved and when its line is saved, which leaves dead space. Most time will be unwatched, so expect close to 421 MB of Supabase's 500 MB for `balls` alone. That is above the 400 MB at which SPEC asks for a decision. The live database was 13 MB in all on 27 Dec, a day after its reset. It must be checked as it grows.

## Test logins

| Role | Login |
|---|---|
| Fan | `judge@example.com` / `Judge123$` |
| Admin | `admin@example.com` / `Admin123$`. Public demo admin. It can only start the extra `sandbox` match. |

## Known limitations

In this build:

- On the live link, a WebSocket with an invalid `since` or an unknown match stays open and silent for about 20 s and then ends with 1006, instead of closing with 4400 or 4404. It works locally. See [above](#load-test-live-link).
- Rare balls are simplified. 5 runs off the bat count as 4, a no-ball is always one run, and a wicket has no runs. A wide worth more than one run counts as that many one-run wides, so there are slightly more wides than in real matches. 3 byes or leg-byes count as 2, and 5 as 4.
- The spin group is an estimate, because Cricsheet doesn't say how anyone bowls. Middle-overs bowlers with a stumping in the three seasons count as spin, so spinners without one are in the middle-overs group.
- Any bowler can get a stumping, even a fast one, because dismissal types don't depend on the bowler.
- When a match ends, its final score is on screen only until the next match's details arrive, usually a fraction of a second. The result stays until the next ball.
- A page notices a lost connection only when the browser does. If a network fails silently, that can take a while.
- The offline scorecard needs one earlier visit with a connection. Browsers can delete saved data, for example when space runs out or after weeks without a visit. A private window forgets it when closed.
- Offline, the Live view has no commentary list. The latest ball and its over are shown.
- An earlier match's replay doesn't show the venue, because balls don't carry it. The teams are listed in batting order.
- Replay has no button for the next match. The list has the last 20, and "Earlier match" goes further back.
- Player names inside other text, such as a dismissal ("c Cole b Boll") or commentary, don't open the player's figures. Neither do names in Replay.
- The scorecard covers the current match and the last finished one. Older ones can only be seen in Replay.
- Over the WebSocket, history is shared between clients but sent uncompressed, so `since=0` uses far more bandwidth than a download with `GET .../balls`.
- Two predictions are saved at a time, so that balls stay on time. If hundreds of fans predict in the same second on the small free server, the last ones may be refused because the over has started by then. The largest burst tested is 500, on this computer only.
- The word list can't know every insult or spelling. Words that also have an ordinary meaning, such as "kutta" (a dog), are left to Gemini, so they pass when it can't answer. All swear words on the list are blocked, even in friendly use.
- Emails and phone numbers are replaced before text goes to Gemini, but unusual ways of writing them can be missed. The page asks fans not to share any.
- After a restart, today's Gemini requests for chat are counted from messages stored as `ai`. Requests that failed or timed out aren't in that count. Commentary requests are all counted, in `ai_usage`.
- While a deployment runs two servers, a chat message reaches live only the clients of the server that took it. The others get it when their page next loads the chat.
- In the same way, a commentary line reaches live only the clients of the server that saved it. A page gets it when it next reloads those balls.
- The Commentary list has the last 30 balls, which is 75 s of play. A line that takes longer, such as one rejected twice, arrives after its ball has left the list. It is still stored.
- Two tests sometimes fail when the whole suite loads the computer: "does not let a slow client with over 1,000 queued balls delay the others" and "after downtime bowls one ball at once, then waits as usual". On 26 Dec, each failed in 1 of 5 repeated runs of the main tests. On 27 Dec, the second failed in both of the last two full runs (361 and 353 ms, against a limit of 300 ms), then passed 3 times out of 3 alone. Only the slow-client one was also seen to fail on the code from before commentary.
- Ask the match refuses some fair questions, such as "runs in the last over", because the over needs a number, and names not written in Latin letters. Without Gemini it refuses more, because it needs to know every word.
- While a deployment runs two servers, both could give two balls of one match the same wording.
- The chat limit is kept in memory, so a restart clears it. The page shows only the last 50 messages after a reconnect that missed more.
- The page shows the top 20 of the leaderboard and the fan's own row. Without `limit`, the endpoint still returns everyone.
- The `sandbox` match can be followed only through the API and WebSocket. It has no page, and starting it has no button.
- Changing `ADMIN_EMAIL` creates another admin. The old one stays an admin until it is changed in the database.
- Logging out only forgets the token in that browser. A copied token works until it expires, up to 7 days, or until `JWT_SECRET` changes.
- The name and role on the page come from the last login. The server always checks the real role.
- Sign-ups aren't limited, and the login limit starts again when the server restarts.
- Only downloads from the first ball share the compressed blocks. Any other `since` is compressed again for each request, though large ones count towards the same limit.
- For the first 3 minutes after a restart, no block is kept, so each full download reads the whole history from the database.
- If the database is ever restored while the server runs, restart the server. It could otherwise still send blocks from before.

### Limits of the free plans

The project uses only free services, so these requirements can't be guaranteed (SPEC section 1).

| Requirement | Limitation | Measured so far |
|---|---|---|
| Always live, with a ball at least every 3 s | Render's free server sleeps after 15 minutes without visitors, can be restarted at any time, and takes about a minute to wake. No free fix is guaranteed. Play stops meanwhile, and goes on later with no ball lost. All services share 750 free hours a month, and January needs 744, so the other five are to be suspended from 1 Jan. Without enough hours, the site stops until February | **Not met.** In the 15 h 49 min after the reset, play stopped for 3 h 9 min (from 23:35 IST on 26 Dec) and 8 h 56 min (from 02:59 IST on 27 Dec). Sleep is the likely cause, but Render's log wasn't checked. A restart on 26 Dec stopped it for 85 s |
| An AI line for every ball | Gemini's free quota can change and isn't guaranteed. Lines come in groups, after the ball. A fallback is marked, and doesn't count | [All 3,934 balls](#commentary-on-the-live-link) over an hour old on 27 Dec had one. While watched, 95.7% came within 40 s without a backlog, and 83.0% with one. The quota pays for about 64 watched minutes a day; after that, AI lines come only every 20 minutes |
| AI moderation of chat | The same quota, and a 2 s limit. Without an answer, local rules decide, which is not AI moderation | [In the live checks](#how-chat-is-checked), local rules decided for anything from none to probably all 5 of 5 clean messages, depending on how fast Gemini was |
| Ask the match understood by AI | The same quota: 75 questions a day. After that, keywords, which understand less | [11 of 12 questions](#how-ask-the-match-works) understood by Gemini on the live link |
| Every ball to 50 clients within 1 s | 0.1 CPU | [Passed](#load-test-live-link) on 27 Dec, at most 288 ms. 1 of the first 4 runs, on 24 Dec, broke this limit |
| The full history for everyone who asks | 5 GB of bandwidth a month. Many full downloads could suspend the service until the next month | [One download](#download-sizes) of 22,140 balls: 0.68 MB. Render counted about 151 MB of bandwidth in all from 24 to 27 Dec, load tests included. That isn't a monthly projection: play stopped for hours, and nobody downloaded the full history many times |
| Storage and a live link to 31 Jan | Supabase allows 500 MB, and pauses a project after a week without activity | [About 421 MB](#measured-storage) expected by 31 Jan if play never stops, from local tests. The live database was 13 MB on 27 Dec, a day after its reset |

- **Lost database:** everything since the last backup would be lost with it. Restoring to a PC works, but moving a backup to a new live database hasn't been rehearsed.
- **Google may use what is sent.** On the free tier, chat messages and questions can be read by people and used to improve Google's products. The page says so.
- **The age and region notice doesn't block anyone.** Google's terms for the Gemini API were read on 27 Dec 2026. Developers must be 18 or over. Apps must not be aimed at under-18s, or likely to be used by them. Users in the EEA, Switzerland and the UK need the paid service, which this project doesn't use. So the footer and the sign-up form say "Demo for people aged 18 or over, outside the EEA, Switzerland and the UK." Nothing checks a visitor's age or country, so people outside those conditions can still sign up and use the AI features.

### Not proven yet

SPEC section 8 lists the evidence that is required. These parts are missing:

| Claim | Status |
|---|---|
| The compressed full history works on Render at full size, 241,920 balls | **Not run** on Render. It passed on a PC. On the live link, only 22,140 balls were tested |
| A late commentary line reaches everyone after its block was compressed | **Not run** on Render. The download part passed on a PC |
| Bandwidth stays under 5 GB a month | **Not run** as required: an hour without visitors, an hour with 10, and a monthly projection. Only the total so far is known, about 151 MB from 24 to 27 Dec |
| Slow moderation can't let a sixth message through | **Partly passed.** On the live link, six messages one after another were tested, but not six sent together. That passed on a PC, with a simulated Gemini |
| 500 balls in one commentary request | **Passed** from a home computer. The 20 batches in a row weren't repeated from Render |

## AI usage

- **While building:** Claude Code (Claude Opus 5.6) helped write the specification and these documents. [AI_LOG.md](AI_LOG.md) records prompts and responses from 23 Dec 2026.
- **In the product:** Gemini Flash-Lite checks chat messages. It also writes a line of commentary for each ball. It also works out what a question to "Ask the match" is about. It never supplies the numbers in "Ask the match" answers.

## Credits

The number tiles use Bebas Neue by Dharma Type, under the [SIL Open Font License 1.1](src/web/fonts/bebas-neue-OFL.txt).

Simulation calibrated with data from [Cricsheet](https://cricsheet.org), [ODC-By 1.0](https://opendatacommons.org/licenses/by/1-0/). Only averages of groups are in this repo, in `src/server/calibration.ts`: no real match, team or player.
