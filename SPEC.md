# Krikbuzz Live: technical specification

Status: **revision 12**. All mandatory features are built. M3 and M5 are done, each with a known limit that the README explains. Section 3.9 was calibrated, and a restore from our own backups passed, on 26 Dec 2026. O1 was decided on 24 Dec 2026: the database is Supabase. O2 was decided on 26 Dec 2026: the five other Render services are suspended for January. One decision, O3, is open (section 1), and unproven claims are listed under "Evidence required" (section 8). Provider limits were checked on 23 Dec 2026.

Labels, used where the source matters:

- **[O]** organiser requirement
- **[Y]** your confirmed decision
- **[E]** engineering recommendation, approved with this document unless you object

Contents: [1 Decisions](#1-decisions) · [2 Scope](#2-scope-and-priorities) · [3 Specification](#3-technical-specification) · [4 Database](#4-database-schema) · [5 Architecture](#5-architecture) · [6 Plan](#6-plan) · [7 Risks](#7-risks-and-assumptions) · [8 Testing](#8-testing) · [9 Submission checklist](#9-submission-checklist)

---

## 1. Decisions

### Confirmed

| # | Decision [Y] |
|---|---|
| **A** | WebSocket: `since=0` sends **every stored ball from the very first**, then live. `since=N` sends every ball after N, then live. No `since` means live only. Always in order, with no gaps or duplicates |
| **B** | Render free plan, Singapore region |
| **C** | Gemini Flash-Lite, **free tier only**, as the only AI provider, with local fallback rules |
| **D** | A **live probability-based simulator** creates each delivery as the match progresses. Players are fictional, with profiles calibrated from Cricsheet statistics |
| **E** | **The whole project costs nothing.** No paid service, billing or subscription, now or later |

### Open: not decided

Nothing below is approved.

| # | Question | Facts | Needed by |
|---|---|---|---|
| **O3** | What is cut first if time runs out? | **Current order:** bonus, visual polish, Replay's earlier matches, calibration detail. **Proposed order:** visual polish, Replay's earlier matches, calibration detail, bonus. Replay and calibration stay in scope either way | Only if work slips |

### Decided: O1, the database is Supabase

Decided on 24 Dec 2026, on the free plan in Singapore. It avoids Render's 30-day expiry and deleting another project's database. The condition was under about 350 bytes for each stored ball: 274 bytes were measured locally with commentary, compacted. The cost is a 500 MB limit instead of 1 GB, and database traffic that probably counts towards Render's 5 GB (**not measured**).

### Decided: O2, all five other Render services are suspended in January

Decided on 26 Dec 2026 [Y]: you suspend them from 1 to 31 January. All services in the workspace share 750 free hours a month, and this project alone needs 744 in January, which leaves only 6. If the hours run out, every free service is suspended until the next month. **Still to do on 1 Jan.**

### Decided: the admin login is public

Decided on 27 Dec 2026 [Y]: the demo admin's login is in the README, because the submission form has no private field. That admin can only start the extra `sandbox` match.

**Recommendation [E], not a decision**

- **O3:** The proposed order, because the bonus is worth up to 30 points.

### Zero-cost rule [Y]

- No payment method is added to Render, and no billing account is linked to the Gemini project (both confirmed on 26 Dec). Going over a limit then causes a refusal or suspension, never a charge.
- Every dependency must be free to use. A feature that would need payment is reduced or reported as a limitation.

### Mandatory requirements that free plans can't guarantee

These are open conflicts, not solved problems. The README will report them with measured results.

| Requirement [O] | Limitation | What the free version does |
|---|---|---|
| M6: one AI line for **every** ball | Gemini's free quota for your account is unknown, not guaranteed, and can change | Every ball is queued for a genuine AI line until it gets one. Lines are grouped, so they arrive later than the ball. While a ball waits too long, a marked fallback is shown, which **does not meet this requirement** |
| M5: **AI** moderation of chat | Same quota | AI checks each message the local list doesn't already block, while quota lasts. After that, local rules alone decide, which is **not AI moderation** |
| M6: Ask the match | Same quota | AI interprets questions while quota lasts, then keyword matching does. Numbers come from the database either way |
| Always-live demo, a ball at least every 3 s | The free server sleeps, restarts and has a monthly hour limit | See "Sleeping" below |
| Every ball to 50 clients within 1 s | 0.1 CPU | Tested on 24 Dec, when 1 of 4 runs broke this limit. Every run since has passed, most recently on 27 Dec (288 ms at most) |
| Full history for every client that asks for `since=0` | 5 GB of bandwidth a month | Every ball is sent, but heavy use could suspend the service (3.5) |
| Persistent storage and a live link to 31 Jan | Supabase pauses a free project after a week of inactivity and allows 500 MB. We found no stated expiry | The match writes a ball every 2.5 s while the server is awake. Size is checked weekly, and we keep our own backups (section 5). A restore from them passed on 26 Dec |

**Gemini eligibility: terms read on 27 Dec.** India is on Google's [list of available regions](https://ai.google.dev/gemini-api/docs/available-regions). [Google's terms](https://ai.google.dev/gemini-api/terms) also set these conditions:

- Developers must be 18 or over.
- Apps must not be aimed at under-18s, or likely to be used by them.
- Users in the EEA, Switzerland and the UK need the paid service, which rule E excludes.

So the page footer and the sign-up form say: "Demo for people aged 18 or over, outside the EEA, Switzerland and the UK." **Limitation:** the notice doesn't block anyone. Nothing checks a visitor's age or country.

### Limits: what is known and how

**Published by the provider** (checked 23 Dec 2026; the same for every account)

| Limit | Source |
|---|---|
| The free web service sleeps after 15 minutes without inbound traffic and takes about a minute to wake | [Render](https://render.com/docs/free) |
| Render may restart a free service at any time | Same |
| 750 free hours a month per workspace; January needs 744. Beyond that, free services are suspended until the next month | Same |
| 0.1 CPU and 512 MB of memory | [Render](https://render.com/docs/compute-plans) |
| Free Supabase database: 500 MB of storage and 5 GB of bandwidth a month; paused after a week of inactivity | [Supabase](https://supabase.com/pricing) |
| 5 GB of outbound bandwidth a month. Without a payment method, free services are then suspended for the rest of the month | Same |
| WebSocket messages, web responses and **database exports to outside Render** all count as bandwidth | [Render](https://render.com/docs/outbound-bandwidth) |
| `gemini-3.5-flash-lite` is available free of charge | [Google](https://ai.google.dev/gemini-api/docs/pricing) |
| Free-tier content may be used to improve Google's products, and people may read it. Personal information must not be submitted | [Google](https://ai.google.dev/gemini-api/terms) |
| Limits apply per project, are not guaranteed, and daily quotas reset at midnight Pacific time | [Google](https://ai.google.dev/gemini-api/docs/rate-limits) |

**Specific to your accounts.** Blank values are not verified yet. The Gemini limits are needed before AI features are configured.

| Check | Where | Value |
|---|---|---|
| Gemini free requests per minute (`GEMINI_RPM`) and per day (`GEMINI_RPD`) | AI Studio, Rate limit page | 15 a minute and 500 a day (as set in `.env`, 26 Dec) |
| Gemini input tokens per minute (`GEMINI_TPM`) | Same page | 250,000 (as set in `.env`, 26 Dec) |
| Gemini eligibility: the project is on the free tier, a test request works, and the terms' user-location and age conditions have been checked against this demo | AI Studio, and Google's terms | Free tier, and requests work (26 Dec). Terms read on 27 Dec, and a notice added (above) |
| Other free services in your Render workspace | Render | 5 web services (checked 23 Dec), to be suspended from 1 to 31 Jan (O2) |
| Render free hours used in December | Render, Billing page | ______ |

**Use so far, on 27 Dec**

| Measure | Value |
|---|---|
| Render bandwidth, 24 to 27 Dec, load tests included | About 151 MB of 5 GB a month |
| Render memory, highest on 27 Dec | 96 MB of 512 MB |
| Live database on Supabase | 13 MB of 500 MB |

**Third-party estimates: not used as design limits**

| Estimate | Source |
|---|---|
| Gemini free tier: about 15 requests a minute and 500 a day | [Tracker sites](https://freeinference.dev/providers/google-ai-studio--gemini-api/) |
| Render staff have called keep-awake requests misuse | A forum post seen only in search results |

The server also obeys Google's own "too many requests" replies, so a wrong setting slows AI features but can't break the match.

### Sleeping on the free plan

**There is no guaranteed free way to prevent it.** An outside monitor requesting `/api/health` every 5 minutes reduces how often it happens. It can fail, Render can still restart the service, and Render may object to it.

If the service sleeps, the match pauses, the next visitor waits about a minute, and play resumes from the stored state with no lost balls. During that time the demo is **not** "always live", as the brief requires. **This conflict is unresolved under the zero-cost rule.**

---

## 2. Scope and priorities

| Priority | Work | Points |
|---|---|---|
| 1 | Realtime: 50 clients, reconnect | 20 |
| 2 | AI: commentary, Ask | 18 |
| 3 | Predictions and leaderboard | 15 |
| 3 | Engineering: tests, docs, commits, UX | 15 |
| 5 | Live feed and data model | 12 |
| 6 | Auth and roles | 10 |
| 6 | Fan chat | 10 |
| 8 | **One bonus:** offline scorecard (PWA) [Y]. **Done**, see 3.14 | up to 30 |

Points decide where extra effort goes. Build order follows dependencies, so auth and the live feed come first. The bonus starts only when every mandatory item works on the live link. **G1 and G2 are not planned for this build** [Y].

---

## 3. Technical specification

### 3.1 Stack [Y]

TypeScript, Node, Fastify, `ws`, Postgres, and React built with Vite. **One service** serves the web app, `/api` and `/ws`. No Redis, separate queue system, second service or second AI provider. The server (Render) and the database (Supabase) are both in Singapore.

### 3.2 Terms

| Term | Meaning |
|---|---|
| Match centre | The permanent public page and API id, `demo` |
| Match cycle | One complete T20 match played inside a match centre. **Internal only** |
| Innings | 1 or 2, within one match cycle |
| `seq` | Ball number for the match centre. Never resets, across innings or cycles |

### 3.3 API contract

Paths, methods and request fields are [O]. Access rules are [Y], except admin-only `simulate`, which is [O]. Leaderboard and match fields are [Y] where agreed. Status codes and other response fields are [E], except 422, which is [O]. Bodies are JSON.

| Endpoint | Access | Success | Errors |
|---|---|---|---|
| `GET /api/health` | Public | 200 `{ "status": "ok" }` | |
| `POST /api/auth/signup` `{email,password,name}` | Public | 201 `{ token, user }` | 400, 409 |
| `POST /api/auth/login` `{email,password}` | Public | 200 `{ token, user }` | 400, 401, 429 |
| `GET /api/matches` | Public | 200 `{ "matches": [Match] }`, `demo` first | |
| `GET /api/matches/:id/balls?since=` | Public | 200 `{ "balls": [Ball] }`, every ball after `since` | 400, 404, 429 |
| `/ws?matchId=&since=` | Public | Messages in 3.5 | Close codes in 3.5 |
| `POST /api/matches/:id/predictions` `{innings,over,bucket}` | Logged in | 201 `Prediction` | 400, 401, 404, 409 |
| `GET /api/matches/:id/leaderboard` | Public | 200 `{ matchId, leaderboard: [LeaderboardEntry] }` | 404 |
| `POST /api/matches/:id/chat` `{text}` | Logged in | 201 `ChatMessage` | 400, 401, 404, 422, 429 |
| `POST /api/matches/:id/ask` `{question}` | Logged in | 200 `{ answer, answerSource, refused, asOfSeq }` | 400, 401, 404, 429 |
| `POST /api/matches/:id/simulate` | Admin | 202 `{ status, matchId }` | 400, 401, 403, 404 |

**Additions [E]**

| Endpoint | Access | Success | Why |
|---|---|---|---|
| `GET /api/matches/:id/chat` | Public | 200 `{ "messages": [ChatMessage] }`, last 50, oldest first | A refresh would lose the conversation |
| `GET /api/matches/:id/history` | Public | 200 `{ "matches": [FinishedMatch] }`, the last 20 with a result, newest first. 404 for an unknown match centre | Replay lists the matches to choose from |
| `GET /api/matches/:id/predictions` | Logged in | 200 `{ currentMatchStartSeq, predictions: [Prediction] }`, the caller's own, newest first | A refresh would lose them |
| `limit` (1 to 1,000) and `userId` on `GET .../leaderboard` | Public | The top entries, plus that fan's own row if it is further down. Without `limit`, everyone | The page needs only the top 20 and the fan |
| `limit` on `GET .../balls` (1 to 1,000) | Public | At most that many balls | Replay loads old matches in pieces. Without it, everything is returned |

**Which match a prediction belongs to.** Each match is identified by its `matchStartSeq`, the `seq` of its first ball. It is already public, never repeats, and appears on every `Prediction`.

| Request | Returns |
|---|---|
| `GET .../predictions` | The caller's predictions for the current match **and the one completed just before it** |
| `GET .../predictions?matchStartSeq=N` | Their predictions for that match, however old. 404 if no match starts at N; 400 if N is invalid |

`currentMatchStartSeq` tells the app which ones are current. The last ball of a match scores its final over and starts the next match together, so without the completed match a fan could never see that result. Predictions are never deleted.

**`FinishedMatch`** has `matchStartSeq`, `lastSeq`, `team1`, `team2`, `innings`, `result`, `venue` and `endedAt`. `innings` holds two entries, the side that batted first and then the other, each with `team`, `score`, `wickets` and `overs`. `lastSeq` is the match's last ball, so the app can ask for exactly that match's balls. The seed and the match's number are never included. The scores are counted from the stored balls by one query, which reads only those 20 matches and uses the shared database limit.

**`since` over REST:** missing or 0 returns the full stored history, because the contract says "every ball after `seq`". Over WebSocket, 0 means the same: everything from the first ball. Only a missing `since` differs, because there it means live only (3.5). Nothing is left out or split into pages unless the caller sends `limit`.

**Serving the full history [E].** By 31 Jan the full history is estimated at 545 to 683 MB of JSON, so it is compressed in reusable pieces:

- Balls are grouped into blocks of 500. A full block is compressed the first time it is requested, then kept in memory and reused. If a commentary line in it changes, only that block is dropped, and it is compressed again when next requested. At most 48 MB of blocks are kept for each match centre; beyond that, the least recently used are dropped.
- A response with no `limit` and `since` of 0 or missing joins those blocks into **one valid gzip stream**, with a single header and checksum. Separate gzip files placed end to end aren't used, because some clients may read only the first. Newer balls are compressed on request. A client that doesn't accept gzip gets the same data uncompressed, sent in blocks.
- Nothing is rebuilt at startup, because reading the whole history after every restart could use over 300 MB of a remote database's bandwidth. The first full download after a restart is therefore slower. Live balls always come first.
- There is no download limit until a response without `limit` passes about 10 MB compressed, whatever its `since`. The size is estimated from the number of balls, at the 30 bytes a ball measured on the live match on 26 Dec, so that is 333,333 balls, or about 9.6 days of play. After that, responses of that size are limited to 30 an hour per IP address, then 429. Until then, 50 test clients behind one address can all download everything. This reduces the bandwidth risk but doesn't remove it.
- These blocks serve REST only. WebSocket `since=0` sends separate messages and doesn't benefit from them (3.5).

- For the first 3 minutes after startup, blocks aren't kept, because another server may still be adding lines during a deployment.
- Other JSON responses over 1 KB are compressed one by one. The built JS and CSS files are compressed once, by the build.

**Status: built.** Measured at full size on this PC only (26 Dec). On the live link, one download of 22,140 balls passed on 26 Dec. On Render at full size it is **Not run**. See "Evidence required" in section 8.

**Errors** always look like this:

```json
{ "error": { "code": "over_not_open", "message": "Predictions for this over are closed." } }
```

| Status | Codes |
|---|---|
| 400 | `invalid_request` |
| 401 | `unauthorized` (missing, invalid or expired token), `invalid_credentials` (login) |
| 403 | `forbidden` |
| 404 | `not_found` |
| 409 | `email_taken`, `prediction_exists`, `over_not_open` |
| 422 | `message_blocked` |
| 429 | `rate_limited`, with a `Retry-After` header in seconds |
| 500 | `internal_error`, with no internal details |

**Validation:** email up to 254 characters; password 6 to 128; name 1 to 50; chat text 1 to 300; question 1 to 300; innings 1 or 2; over 1 to 20; bucket exactly `0-5`, `6-10` or `11+`; `since` a whole number of 0 or more. Unknown body fields are ignored, including `role` at signup.

**Authentication:** `Authorization: Bearer <token>`. The token is signed with `JWT_SECRET`, holds only the user id and expiry, and lasts 7 days. The server reads the role from the database on every admin request. Signup always creates a `fan`. The only admin is created at startup from `ADMIN_EMAIL` and `ADMIN_PASSWORD`. The live demo's admin login is public (section 1).

**Login limit [E]:** 10 failed attempts for one email **from one IP address** in 15 minutes, then 429. Counting both together means nobody can lock another person, or the admin, out from elsewhere, and many fans or tests behind one address don't block each other. On Render, the visitor's address is read only from `CF-Connecting-IP`: Render's proxy sets it, and refuses a request that brings its own with 403. `X-Forwarded-For` is never used, because a value sent by the visitor stays in it, so Fastify's `trustProxy` stays off. Anywhere else, the connection's own address is used. The addresses of one IPv6 /64 count as one, because a single visitor usually has a whole /64.

**`simulate`** plays one simulated match in the `sandbox` match centre. The body is optional: `{ "seed": 123, "scenario": "standard" }`. Scenarios are `standard`, `extras`, `all_out` and `tie`. It returns `"status": "started"`, or `"already_running"` with no change if a match is in progress, as is always the case on `demo`.

### 3.4 Shared data types

Defined once in a shared TypeScript file used by server, client and tests. JSON uses camelCase, the database snake_case. Times are ISO 8601 in UTC. Values that don't apply are `null`, never left out.

**Ball**

```json
{
  "type": "ball", "seq": 101, "innings": 1, "over": 5, "ball": 3,
  "runs": 4, "batterRuns": 4, "extras": 0, "extrasType": null,
  "legalBall": true, "freeHit": false, "wicket": false, "dismissal": null,
  "battingTeam": "Team A", "striker": "Player A", "nonStriker": "Player B", "bowler": "Player C",
  "description": "Player C to Player A, four runs",
  "commentary": null, "commentarySource": null,
  "result": null, "emittedAt": "2026-12-24T10:00:00.000Z"
}
```

| Fields | Notes |
|---|---|
| `type`, `seq` [O] | `"ball"`, and a strictly increasing integer, one higher for each ball. Always a JSON number: `node-postgres` returns `bigint` columns as text by default, so the server converts them |
| `innings`, `over`, `ball` [Y] | Overs start at 1. A wide or no-ball shares its number with the delivery that follows |
| `runs`, `extras`, `extrasType`, `legalBall` [Y] | `runs` = `batterRuns` + `extras`. Types: `wide`, `no_ball`, `bye`, `leg_bye`. Only the first two are not legal |
| `striker`, `nonStriker`, `bowler`, `wicket`, `dismissal` [Y] | `dismissal` is `{ kind, playerOut, fielder }`. Kinds: `bowled`, `caught`, `lbw`, `run_out`, `stumped` |
| `battingTeam`, `description` [Y] | `description` is built by rule from the ball's facts and is never presented as AI |
| `batterRuns`, `freeHit`, `emittedAt` [E] | Batter's own runs, free-hit marker, and server time for measuring delay |
| `commentary`, `commentarySource` [E] | The line, and `ai` or `fallback`. Both are null until a line arrives; the app shows `description` meanwhile |
| `result` [E] | Null, except on a match's last ball, for example `"Team A won by 5 wickets"` |

**Other types**

| Type | Fields |
|---|---|
| `User` | `id`, `email`, `name`, `role` (`fan` or `admin`) |
| `Match` | `id`, `team1`, `team2`, `status`, `venue`, `currentInnings`, `currentOver`, `score`, `wickets`, `legalBalls`, `runRate`, `target` [Y]; `battingTeam`, `mode` (`simulation`), `lastSeq`, `matchStartSeq`, `lastResult`, `overs` [E] |
| `Prediction` | `id`, `matchId`, `matchStartSeq`, `innings`, `over`, `bucket`, `status` (`pending`, `scored`, `void`), `points` (null until scored), `createdAt` |
| `LeaderboardEntry` | `rank`, `userId`, `name`, `points`, `correctPredictions` (exact predictions only) [Y] |
| `ChatMessage` | `id`, `matchId`, `userId`, `userName`, `text`, `createdAt` |

- **Match status:** `live`; for `sandbox` also `idle` before its first match and `completed` after one. While `idle`, `team1`, `team2`, `venue`, `battingTeam`, `target` and `lastResult` are null, and the score fields are as before a first ball. Once `completed`, they show the finished match, and `lastResult` is its result.
- **`currentOver`** is the last over that has started, and 0 before an innings' first ball. The next over is `currentOver + 1`.
- **`matchStartSeq`** is the `seq` of the current match's first ball, or the next `seq` if it hasn't been bowled.
- **`target`** is null in the first innings. **`runRate`** has two decimals, and is 0 before a legal ball.
- **`overs`** is the usual cricket text, built from `legalBalls`: 75 legal balls is `"12.3"`, and 78 is `"13.0"`.
- No cycle or loop identifier is public [Y]. Clients know a new match has begun because the previous ball carried a `result`.

The app labels the demo **"Simulated match"**, so nobody takes it for a real fixture.

### 3.5 Live delivery and reconnect

**Server messages.** The client sends none; anything it sends is ignored.

| Message | Fields |
|---|---|
| `ball` [O] | The `Ball` type in 3.4 |
| `commentary` [E] | `type`, `seq`, `commentary`, `commentarySource`. Updates a ball already sent, and never changes `seq` order |
| `chat` [E] | `type`, `message` (a `ChatMessage`) |
| `over_result` [E] | `type`, `innings`, `over`, `runs`, `bucket`. Clients then refresh the leaderboard and their own predictions |

**Close codes:** 4400 for an invalid `since`, 4404 for an unknown match, 1001 when the server is restarting.

**Start point**

| `since` | History sent before live balls |
|---|---|
| Missing | None |
| `0` | Every stored ball, from the very first, in all matches |
| `N` | Every stored ball after N, in earlier matches too |
| Beyond the latest | None |

So `since` always means "every ball after this number", over both REST and WebSocket. Our own app never needs `since=0` for Live: it starts from the current match (3.6).

**On connection** the server:

1. **Starts queueing first.** It adds the socket to the match centre before reading any history. From then on, each live ball goes into that socket's queue.
2. **Sends history.** It reads the stored balls set by the start point above, in order, in blocks.
3. **Sends the queue.** It sends queued balls in order, skipping any whose `seq` was already sent as history.
4. **Switches to live.** Emptying the queue and marking the socket live happen in one uninterrupted step, so no ball can arrive in between.

**Why there is no gap:** every ball is saved before it is broadcast. A ball saved before the history read is in the history; one broadcast after step 1 is in the queue. A ball in both is sent once.

The server remembers the last `seq` sent to each socket. It skips anything at or below it, and if the next ball isn't exactly one higher, it reads the missing ones from the database first. If a queue passes 1,000 balls, it is dropped and the server continues from the database instead, so a slow client can't use up memory.

The app checks too: if a ball's `seq` isn't exactly one higher than the last, it discards that ball and reconnects from the last good `seq`. If the server then confirms the same jump, which can only follow a database restore, the app accepts it.

The app waits 1, 2, 5, then 10 s between reconnect attempts. The server pings every 25 s and drops sockets that don't answer. Chat isn't replayed over the socket, so after a reconnect the app reloads it with `GET .../chat`.

**Long histories.** `since=0`, or a very old `seq`, sends everything after it. Sizes use the exact `Ball` format in 3.4, before compression: 404 bytes without a commentary line, and 506 with a 100-character AI line.

| History | Size per client | 50 clients together |
|---|---|---|
| 1 match, 250 balls | 0.10 to 0.13 MB | 5 to 6 MB |
| 1 day, 34,560 balls | 14 to 17 MB | 0.7 to 0.9 GB |
| 7 days, 241,920 balls | 98 to 122 MB | 4.9 to 6.1 GB |
| To 31 Jan, about 1.35 million balls | 545 to 683 MB | 27 to 34 GB |

**Bandwidth conflict.** Render's free allowance is 5 GB a month. Without compression, 50 clients asking for `since=0` once would use all of it after about 6 to 7 days of history, and the service would be suspended for the rest of the month. The database therefore starts fresh just before submission, and WebSocket compression stays **off** [E], and wasn't measured: `ws` would compress every message again for each client, on a server with 0.1 CPU, and a single ball is too small to shrink much. Neither step removes the conflict.

An earlier throwaway test took 1.4 s to send 1 day to 50 clients, and 21 s to send 7 days. Other fans' live messages were delayed by at most 0.64 s. It used smaller 376-byte messages on a developer PC, with no database or internet link, so these are **not results for the deployed system**, which has 0.1 CPU.

To keep this workable [E]: history goes out in blocks of 500 balls, recent blocks are shared between clients, and live messages get priority between blocks.

**Timing:** one ball every 2.5 s, measured from the previous ball's stored time. Innings and match changes add no pause, because the limit is 3 s [O].

### 3.6 Live and Replay modes [Y]

These are two views in the browser. The server has no replay state, so one fan's replay cannot affect anyone else.

| | Live | Replay |
|---|---|---|
| Opens at | The latest ball | The start of the current match, or an earlier match |
| Data | WebSocket | Stored balls, through `GET .../balls` |
| Controls | None | Play, pause, speed, jump to over |
| Live scoreboard | Main view | Stays pinned at the top and keeps updating |
| WebSocket | Open | **Stays open** |

**Opening Live:** the app reads `matchStartSeq`, loads the current match's balls once over REST to fill the scorecard, then connects with the highest `seq` it has, so no ball is missed between the two steps. If the match has no balls yet, it connects with `matchStartSeq - 1`. It shows the latest ball at once and doesn't animate the earlier ones.

**Choosing a match [Y]:** Replay lists the current match first, then the last 20 finished ones from `GET .../history`. It loads only the chosen match's balls, at most 300 in a request.

**Earlier matches:** the app also pages backwards with `since` and `limit`, using `result` to find where each match ends.

**Reconnect is separate.** It happens automatically after a dropped connection, uses the last live `seq`, and never uses the replay position. "Back to Live" only changes the view.

### 3.7 T20 rules [Y]

- Two innings, up to 20 overs each, six legal balls per over.
- An innings ends at 10 wickets, 20 overs, or when the target is passed.
- The target is the first-innings total plus 1. The result is a win by runs, a win by wickets, or a tie. There is no super over [E].
- Wides and no-balls add a run and are bowled again. A no-ball is followed by a free hit, on which only a run-out counts. If the free-hit ball is itself a wide or no-ball, the next ball is also a free hit.
- Strike changes on odd runs and at the end of an over.
- A bowler bowls at most 4 overs, and never two in a row.
- Bowler figures exclude byes and leg-byes. Run-outs are not credited to the bowler.
- Overs and run rate count legal balls only [O].
- A delivery has at most one type of extra [E]. Rarer cases, such as penalty runs or a no-ball with byes, are not simulated.

### 3.8 Predictions [Y]

| Rule | Detail |
|---|---|
| Which over | Only the next over of the active innings. Any other over from 1 to 20 gets 409 `over_not_open`; anything outside that range gets 400 |
| Lock | When the over's first delivery is stored, even if it is a wide |
| Submissions | One per fan per over. A second attempt gets 409 `prediction_exists`; the first cannot be changed |
| Request | `{innings, over, bucket}` only. There is no `nextMatch` and no public loop field |
| Points | `0-5`, `6-10`, `11+` [O]. Exact 10, adjacent 3, otherwise 0 |
| Runs counted | Everything in the over, including extras [E] |
| Over cut short | Scored if at least one ball was bowled. If the innings ends before the over starts, the prediction is `void` [E] |
| Leaderboard | Points, then exact predictions; cumulative across matches |
| Match cycles | The server adds the internal cycle number, so over 5 today and over 5 in the next match are separate |

**First over of an innings.** When an innings ends, the next one becomes active in the same transaction, so its first over is open for prediction until its first ball. That is only about 2.5 s, or 2 overs in roughly 40. Every other over gives fans about 15 s.

### 3.9 Live simulator [Y]

| Role | Source |
|---|---|
| **Public demo deliveries** | Our simulator, one delivery at a time, at the moment each is released |
| **Test deliveries** | The same simulator, with fixed seeds or scripted situations |
| **Calibration data** | Cricsheet IPL files, read once by a developer script. Only the resulting probability table is used; no real match enters the app |
| **Players and teams** | Fictional squads in one file, with skill profiles |

**How one delivery is made**

1. Start from the probability table for the phase of play: overs 1 to 6, 7 to 15, or 16 to 20.
2. Adjust for the batter's and bowler's profiles, wickets in hand and, in a chase, the required run rate.
3. Draw one outcome: 0, 1, 2, 3, 4, 6, wicket, wide, no-ball, byes or leg-byes. A wicket then draws its type and fielder.
4. Apply the T20 rules in 3.7.

The adjustments are multipliers with fixed limits, so no situation can produce absurd results.

**Profiles.** Each fictional player gets a batting type (opener, anchor, finisher, lower order) and a bowling type (new ball, middle overs, death overs, spin). Values come from **groups** of real players, never one individual, plus a small variation of at most 5%. The calibration script stops if a fictional player has the surname and first initial of any real player in the source files.

**Calibration, as built on 26 Dec 2026**

| Part | Rule |
|---|---|
| Source | IPL seasons 2024, 2025 and 2026: 210 of 219 matches. Left out: no-results, DLS matches, and those that rain shortened without DLS. Super overs are left out too |
| Batting types | Where a real batter faced most of their balls: positions 1 and 2, 3 and 4, 5 to 7, or 8 and below |
| Bowling types | The phase in which a real bowler bowled more than usual. Cricsheet doesn't record bowling style, so a middle-overs bowler with a stumping counts as spin. This is an estimate |
| Who bowls | Each type is chosen for an over as often as in the source for that phase, within the limits in 3.7 |
| Wickets in hand | Three groups for each phase: many, some or few |
| Required rate | Five groups, from under 7 to over 18 an over, and one for the first innings |
| Limits | Each adjustment is between 0.5 and 2, and all of them together between 0.3 and 3 |
| Rare deliveries | They count as the nearest one in step 3. 5 runs count as 4; runs off a no-ball are left out; a wide worth more counts as that many one-run wides; a wicket has no runs |

**Match lifecycle**

| Stage | What happens |
|---|---|
| New match | The server picks two squads, a venue, the toss and a **random secret seed**, and saves them |
| Each ball | The next delivery depends on the seed, its position in the match and the current state. It does not exist before that moment |
| Innings end | Innings 2 becomes active with its target |
| Match end | The result is saved and the next match is created in the same step. `seq` continues |
| Restart | The server rebuilds the state from the current match's stored balls and carries on. A ball lost before saving is recreated identically |
| Sleep or outage | Play pauses and resumes. Missed time is not filled with invented balls |

**Secret seed.** The code is public, so anyone who knew the seed could work out future overs and win every prediction. The seed is stored in the database, and never logged or returned.

**Accuracy target [E]:** over 1,000 simulated matches, average total, wickets, boundaries and extras fall within 10% of the source data. **Met** on 26 Dec 2026, for an innings on average:

| Figure | Source | Simulated | Difference |
|---|---|---|---|
| Total | 185.6 | 180.8 | -2.6% |
| Wickets | 6.07 | 6.01 | -1.0% |
| Boundaries | 24.95 | 24.31 | -2.6% |
| Extras (runs) | 8.90 | 8.33 | -6.4% |

**Licence.** Cricsheet's JSON data uses the [Open Data Commons Attribution License](https://cricsheet.org/licensing/), which also covers works produced from it. Credit appears in the app, the README and beside the probability table: "Simulation calibrated with data from Cricsheet, ODC-By 1.0".

### 3.10 Chat

Logged-in fans send up to 300 characters. More than 5 attempts in 10 s gets 429; blocked messages count as attempts, and attempts refused with 429 don't. A local word list, including common Hindi and Hinglish abuse, runs first. AI moderation follows, with a 2 s limit; only the message text is sent, with emails and phone numbers removed. Google's free-tier terms forbid sending personal information, and removing emails and phone numbers can't catch everything. A notice beside the chat box therefore asks fans not to share personal details, and says that messages are checked by Google's AI, may be read by people and may be used to improve Google's products. Abuse gets 422 and is never broadcast. If the AI fails or is out of quota, the local rules decide, and the message is stored with `moderated_by = 'local'` rather than `'ai'`. Chat belongs to the match centre and continues across matches.

**Slow moderation must not let a sixth message through [E].** An attempt counts from the moment it arrives until 10 s **after its response is sent**, so waiting for the AI never uses up the window. The count is raised before moderation starts, so messages sent together are also limited. It is kept in memory, so a restart clears it.

**A response within 2.5 s is a target, not a limit** [Y]. The 2 s AI limit leaves 0.5 s of it for everything else. If the target is missed, that is reported. The AI limit isn't shortened, because that would send more messages to the local rules, and the brief requires AI moderation. A fan may wait slightly longer than 10 s after their first message. `Retry-After` says how long, and errs on the long side while a message is still being checked. **Status: built.** On the live link on 26 Dec, two runs of `test:chat` refused the sixth message. One met the 2.5 s target (slowest 2.36 s) and one missed it (2.94 s).

### 3.11 AI

**Commentary**

The requirement [O]: one line of AI commentary for every ball, generated from the ball data only, never blocking the live feed.

**Primary: Gemini writes a line for every ball.**

| Requirement | How it is met |
|---|---|
| **Every ball** | Each ball is stored as needing a line and stays in the queue until it has one. The queue survives restarts. Balls are never skipped because nobody is watching |
| **AI-generated** | Every primary line comes from Gemini. Nothing is written in advance |
| **Ball data only** | The request holds only stored facts about each ball: players, runs, extras, wicket, over and score. No history, web search or outside knowledge |
| **Never blocking** | A ball is saved and sent first, with `commentary: null`. A separate worker requests the line afterwards and sends it in a `commentary` message |

To fit a free quota, one worker sends **batches** of waiting balls. Someone is "watching" when at least one WebSocket is connected to the match centre:

| Situation | How often | Requests | Target delay |
|---|---|---|---|
| Someone is watching | Every 30 s, waiting balls of the current match, usually 12 | 120 an hour | 95% within 40 s of the ball |
| Nobody is watching | Every 20 minutes, all waiting balls, usually 480 new ones plus any rejected. One scheduled request a run, newest match first | 72 a day | Within about 25 minutes |
| A fan arrives when nobody was watching | At once, waiting balls of the current match | At most one join request a minute | About 30 s |

**Measured on the live link on 26 Dec, 15 minutes each time:** every ball judged got an AI line. While the worker was also catching up with about 11,000 old balls, only 83.0% of 335 came within 40 s, so the watched target was **missed**. Without a backlog, 95.7% of 302 did, so it was met. The other two targets haven't been measured. README has the details.

**Left-over balls.** A run can have more balls than fit in one batch. What is left is sent straight afterwards from the retry reserve, or in the next run if the reserve is used up. With 5% of lines rejected, a test shows that the queue doesn't keep growing.

**Join requests** happen only when the first watcher arrives and balls are waiting. Later joins and reconnects never trigger one; the 30 s schedule covers them. Join requests count as watched requests.

The earlier target of 5 s needed roughly one request per ball, or 1,440 an hour, which a free quota can't be relied on to provide.

**Batch size: 500, confirmed on 26 Dec from a home computer.** It is set by `COMMENTARY_MAX_BATCH`. The trial (`npm run trial:commentary`, 26 Dec) tried 50, 100, 200, 500 and 1,000 balls, at least three times each. We use the largest size that:

- finishes within half of `COMMENTARY_TIMEOUT_MS` every time;
- has at least 95% of its lines accepted;
- fits the tokens-per-minute limit and Gemini's 65,536-token output limit.

1,000 met all three in its first three batches, but then took more than 45 s in 3 of 20 (slowest 48.6 s), so it fails the first. 500 then passed the evidence test in section 8: 20 in a row, the slowest 28.1 s, no line missing and 98.7% accepted. README has the full table. If a batch times out, its balls are retried in batches of half the size, so the same batch can't fail forever.

**The queue is persistent, retryable and duplicate-safe.** It is not a separate system: it is every row in `balls` without an AI line and with fewer than 5 rejections.

| Property | Rule |
|---|---|
| **Persistent** | The ball and its need for a line are saved in the same transaction. A restart loses nothing |
| **Claimed** | Before calling Gemini, the worker reserves the balls by setting `commentary_retry_at` 30 s beyond the request time limit, skipping any already reserved. Two servers running together don't take the same balls. A Gemini request is abandoned after `COMMENTARY_TIMEOUT_MS`, so it normally ends before its reservation does; if it doesn't, the duplicate-safe rule below decides |
| **Retryable** | If the server stops mid-request, the reservation expires and the balls are picked up again. Outages retry with growing delays, up to 30 minutes, for as long as needed, within the retry reserve below. When the daily quota is used up, the worker waits for the reset at midnight Pacific time |
| **Limited** | Only rejected lines count as attempts. After 5, the ball keeps its fallback and is reported, so one bad ball can't block or drain the queue |
| **Duplicate-safe** | A line is saved only if the ball has no AI line yet. The first accepted one wins, even over a fallback, and is never replaced. Only a successful save sends a `commentary` message |

A crash after Gemini replies but before the save can cause a second *request*, which uses some quota, but never a second *line*.

**Missed lines.** A fan who was offline when a line arrived would still have that ball without it. After a reconnect, and for any line missing for 55 s, the app reloads those balls through `GET .../balls`, at most once a minute. Its Commentary list shows the last 30 balls, or 75 s of play, because a line that needs a second request can arrive about 70 s after its ball [Y].

Batches label each ball separately, and each line is checked against **its own ball**. It is rejected if it has a number or player that ball doesn't have, or names the wrong event, such as "six" for a four. A rejected line joins the next batch, so it doesn't cost a request of its own; if rejected again, the fallback shows while later attempts continue.

**Fallback: a small bank of plain lines.** It is used only when the primary fails: a watched ball has no AI line after 45 s, or its line is rejected twice. Fallback lines are marked `"commentarySource": "fallback"`, shown with an "Automatic" label instead of "AI", and **not counted as meeting the requirement**. When Gemini recovers, the worker replaces them, newest match first.

**Sharing the free quota.** One Gemini project, using `gemini-3.5-flash-lite`. `GEMINI_RPD` is divided so that no feature can use up another's share:

| Feature | Share |
|---|---|
| Commentary | 50% |
| Chat moderation | 35% |
| Ask the match | 15% |

Commentary's daily share, **C**, is then divided:

| Part | Size | Used for |
|---|---|---|
| Retry reserve | 20% of C | Failed or timed-out requests, then catching up |
| Scheduled | N = 72, one every 20 minutes | Reaching every ball even if nobody watches |
| Watched | What is left: 0.8C − N | The 30 s schedule and join requests |

- **Watched hours a day = (0.8C − N) ÷ 120.** When these run out, the 20-minute schedule takes over. Balls then show a fallback first and get their AI line later.
- Commentary requests are counted in `ai_usage` (section 4) in one atomic step before each is sent, so restarts and two servers can't pass a limit. A request that fails still counts.
- When the retry reserve is used up, failed batches wait for the next scheduled run.
- **If N is more than 0.8C, the free quota can't cover every ball.** The queue would grow, and it would be reported as an unmet requirement.
- **With 500 requests a day, C is 250.** Batches need at least 173 balls to cover every ball. With batches of 500 and N = 72, 128 watched requests are left: about 64 minutes of watched commentary a day.
- **Why 30 s and 20 minutes [Y], decided on 26 Dec.** Asking every 15 s would halve the watched time to about 32 minutes. 20 minutes bring 480 balls, which fit in one batch of 500; 30 minutes bring 720, which need two, so 96 requests a day.

**Tracking.** Before each request, the server checks requests per minute, **tokens per minute** and requests per day across all three features. It estimates a request's tokens beforehand, then records the real count from Gemini's reply. Commentary uses at most two thirds of each minute's requests and tokens, so a third is always free for chat moderation and Ask.

**Catching up after a Gemini outage.** The backlog grows by 1,440 balls an hour. The scheduled runs are nearly full with new balls, so the retry reserve clears it, one batch after another:

**Days to catch up ≈ backlog ÷ (batch size × retry reserve)**

With batches of 500 and a reserve of 50, that is up to 25,000 balls a day. A 12-hour outage leaves 17,280 balls, or about 35 requests, so it takes under a day, or until the next day if failed requests have already used the reserve. If our own server is down, no balls are bowled, so no backlog builds.

**How we prove it:** a test script watches the live link and measures the share of balls with an AI line and the delay. The goal in normal running is an AI line for at least 99% of all balls within 24 hours. After an outage, the catch-up estimate above applies instead.

**All delay and coverage figures here are targets,** apart from the live result above. They stay labelled that way in every document until measured on the deployed system. The README will then give the measured result, even if it misses the target.

**Ask the match.**

1. The AI maps the question to one of a fixed list of queries: score, run rate, target, top scorer, best bowler, last wicket, a player's figures, or runs in an over.
2. The server runs that query on the current match's stored balls.
3. A template builds the answer. **The AI never supplies a number.**
4. Anything outside the list, or missing from the data, gets a clear refusal. That includes predictions such as "who will win?"
5. If the AI is down or out of quota, keyword matching covers the common questions.

`answerSource` is `ai` when Gemini interpreted the question and `fallback` when keyword matching did. A fallback answer is accurate, but it is not an AI feature and isn't described as one.

**Per-fan limit [E].** Ask allows 10 questions a minute, counted from each question's arrival, then 429. Invalid questions don't count.

**Details, built on 26 Dec [E]**

- Gemini gets the question, with emails and phone numbers removed, and this match's team and player names. It returns a query from the list or `none`, plus a player, over or innings if named. The server waits at most 4 s.
- The server refuses the choice if the question has a prediction, an opinion, another match or the required run rate; if the player isn't in this match, wasn't named or is one of several; or if the over wasn't named by number or bowled. Names may have small spelling mistakes, but must be in Latin letters. "The last over" is refused, because it has no number.
- Without an innings, score, run rate and over runs are about the current one, and the rest about the whole match. A team's name means the innings in which it bats, or bowls for best bowler. Every answer says which innings it is about.
- Top scorer is most runs. Best bowler is most wickets, then fewest runs. Everyone level on that is named.
- A fact that doesn't exist yet, such as a target in the first innings, is a refusal: `refused` is true, still with status 200. Before the first ball, the score is 0/0 and the run rate 0.00.
- Keyword matching answers only if it knows every word of the question and exactly one query fits. `asOfSeq` is the match centre's last ball when the answer was read.
- Each request is counted in `ai_usage` before it is sent. If it can't be counted, keywords are used. Questions are never stored or logged.
- The page shows the same Google AI notice as chat.

### 3.12 Security and interface

Argon2id password hashes, computed one at a time so a burst of sign-ups can't delay balls on a small server; 7-day tokens, login attempt limits, and role checks against the database. The admin account comes from environment variables [Y]. Match seeds are never returned or logged.

The app is designed for phones first, with Live, Replay, Scorecard, Predict, Chat and Ask. Each view has loading, empty, error and reconnecting states, keyboard access and screen-reader labels [O].

**Player figures [Y].** On Live and Scorecard, each player's name in the board, the tables, this over, the last wicket and the fall of wickets is a button. It opens a panel with that player's figures for the match on screen. Escape or Close returns to the name. The browser works the figures out from the balls that it already has, so the panel also works offline.

- **Batting:** runs, balls, 4s, 6s, strike rate, dot balls, how out, and runs by over.
- **Bowling:** overs, maidens, runs, wickets, economy, dot balls, wides, no-balls, and runs by over.
- **Dot ball [E]:** for a batter, a ball faced with no run off the bat, so a no-ball or a leg-bye can be one, but not a wide. For a bowler, a legal ball with no run against them, so a bye or leg-bye can be one.
- **Wides and no-balls** count deliveries, not runs.

### 3.13 Configuration

| Variable | Required | Purpose |
|---|---|---|
| `PORT` | Set by Render | Server port |
| `DATABASE_URL` | Yes | Postgres connection. On Render, Supabase's **session pooler** address, because its direct address needs IPv6 on the free plan. Any database on another computer is reached over TLS with certificate checking, which can't be switched off |
| `DATABASE_CA_CERT` | For Supabase | Supabase's root certificate, as text. Its certificates aren't signed by a publicly trusted authority |
| `JWT_SECRET` | Yes | Signs login tokens |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Yes | Creates the admin at startup |
| `GEMINI_API_KEY` | For AI | From a project with **no billing account**. Without it, every AI feature uses its marked fallback |
| `GEMINI_MODEL` | No | Default `gemini-3.5-flash-lite` |
| `GEMINI_RPM`, `GEMINI_TPM`, `GEMINI_RPD` | With the key | Your verified limits. There is no default, so an estimate can't slip in |
| `COMMENTARY_MAX_BATCH` | With the key | Most balls in one request: 500, from the trial in 3.11. There is no default |
| `COMMENTARY_TIMEOUT_MS` | No | Default 90000 |
| `COMMENTARY_WATCHED_GAP_MS` | No | Default 30000 |
| `COMMENTARY_IDLE_GAP_MS` | No | Default 1200000 |
| `BALL_INTERVAL_MS` | No | Default 2500; must not exceed 3000 for `demo` |

`.env.example` lists all of these with empty secrets. Real values never enter the repo.

### 3.14 Offline scorecard [Y]

**Status: done.** Checked on a real phone on the live link on 26 Dec.

After one visit with a connection, the scorecard opens without one, always marked as saved.

- **App files:** a service worker keeps only the built files, in one cache for each version. It never handles API requests, logins or the WebSocket. The page is loaded from the network first; the saved copy opens only if that fails, takes over 4 s, or brings a page that isn't ours. The one exception is Cloudflare's check for a human, which is always shown, because only the visitor can answer it. A new version removes the old one's files.
- **Matches:** IndexedDB holds the balls and details of the current match, written at most once every 3 s, and of the match that ended just before it. Every write replaces both, so nothing older is left. A match never followed on this device is loaded once from `GET .../balls`.
- **On screen:** without a live match, the saved one stands in for it in Live and Scorecard, with "Offline: saved at" and the time. This happens at once if the device is offline or a request fails, after 3 s while the page loads, and after 10 s of reconnecting. The other views say that they need a connection.
- **Nothing is queued:** no message, question or prediction is ever sent later by itself.
- **Reconnecting:** as in 3.5. The page also reacts when the device says that it has lost or regained its connection.
- **Storage that is blocked or full** changes nothing on the live site.

**Cache headers:** files in `/assets/` have names that change with their contents, so they are `immutable` for a year. Icons are kept for a day. Everything else is `no-cache`.

Not included: push notifications, background sync, offline chat and install prompts.

---

## 4. Database schema

**Seven tables.** No delivery exists before it is bowled, so there is no table of future deliveries.

```mermaid
erDiagram
  matches ||--o{ match_cycles : plays
  match_cycles ||--o{ balls : contains
  match_cycles ||--o{ predictions : has
  users ||--o{ predictions : makes
  matches ||--o{ chat_messages : has
  users ||--o{ chat_messages : writes
```

`?` marks a column that may be null. All times are `timestamptz`.

**`users`**

| Column | Type | Rule |
|---|---|---|
| id | uuid | Primary key |
| email | text | Unique, stored in lower case |
| password_hash, name | text | |
| role | text | `fan` or `admin`; default `fan` |
| created_at | time | |

**`matches`** (one row per match centre, holding the current state)

| Column | Type | Rule |
|---|---|---|
| id | text | Primary key: `demo` or `sandbox` |
| mode, status | text | `simulation`; `live`, `idle` or `completed` |
| cycle_no | integer | Current match cycle; 0 before the first |
| last_seq | bigint | Highest `seq` given out; default 0 |
| innings, over_no, score, wickets, legal_balls | integer | Current innings |
| target | integer? | Set in innings 2 |

**`schema_migrations`** records which numbered schema changes have been applied. They run before the server starts, one server at a time. Row level security is on for every table with no policies, so Supabase's own web API can't read them.

**`match_cycles`** (one row per match played)

| Column | Type | Rule |
|---|---|---|
| match_id, cycle_no | text, integer | Primary key; `match_id` refers to `matches` |
| seed | bigint | **Secret** |
| scenario, team1, team2, venue, toss_winner, toss_decision | text | |
| first_seq | bigint | The API's `matchStartSeq`. Unique within a match centre |
| result | text? | Set when the match ends |
| started_at, ended_at | time, time? | |

**`balls`**

| Column | Type | Rule |
|---|---|---|
| match_id, seq | text, bigint | Primary key |
| cycle_no | integer | (match_id, cycle_no) refers to `match_cycles` |
| innings, over_no, ball_no | smallint | Innings 1 or 2; over 1 to 20; ball 1 to 6 |
| striker, non_striker, bowler | text | |
| batter_runs, extras, runs | smallint | runs = batter_runs + extras |
| extras_type | text? | `wide`, `no_ball`, `bye`, `leg_bye` |
| legal_ball, free_hit | boolean | |
| wicket_kind, player_out, fielder | text? | The first two are both set or both null |
| commentary, commentary_source | text? | Both set or both null; source `ai` or `fallback` |
| commentary_attempts | smallint | Rejected lines; default 0 |
| commentary_retry_at | time? | Reserved, or waiting to retry, until then |
| emitted_at | time | |

**`predictions`**

| Column | Type | Rule |
|---|---|---|
| id | uuid | Primary key |
| user_id | uuid | Refers to `users` |
| match_id, cycle_no | text, integer | Refers to `match_cycles` |
| innings, over_no | smallint | |
| bucket, status | text | One of three buckets; `pending`, `scored` or `void` |
| points | smallint? | 0, 3 or 10 once scored; 0 if void |
| created_at | time | |

**Unique:** (user_id, match_id, cycle_no, innings, over_no).

**`chat_messages`**

| Column | Type | Rule |
|---|---|---|
| id | bigint | Primary key, increasing |
| match_id, user_id | text, uuid | Refer to `matches` and `users` |
| text | text | 1 to 300 characters |
| status | text | `pending`, `visible` or `blocked`. Only `visible` is ever sent |
| moderated_by | text? | `ai` or `local` |
| created_at | time | |

**`ai_usage`** [E]: requests that can't be counted from another table

| Column | Type | Rule |
|---|---|---|
| day | date | The day in Pacific time, when Google's quota starts again |
| feature | text | `commentary` or `ask` |
| part | text | `retry`, `scheduled` or `watched` for commentary; `question` for Ask |
| requests | integer | Sent that day |

**Primary key:** (day, feature, part). Chat is still counted from `chat_messages`.

**Extra indexes**

| Index | Used for |
|---|---|
| `predictions` (match_id, cycle_no, innings, over_no) | Scoring an over |
| `chat_messages` (match_id, id) | History |
| `balls` (match_id, seq), only where the source isn't `ai` and attempts are below 5 | The commentary queue |

| Need | How it is covered |
|---|---|
| Identify a cycle | `cycle_no`, never public |
| Continuous `seq` | `last_seq` on the `matches` row, raised in the ball transaction |
| Preserve finished matches | `match_cycles` keeps the result; its `balls` are never deleted |
| Find a match's balls | From its `first_seq` up to the next match's |
| Leaderboard | Added up from scored predictions, so totals can't drift |
| Scoreboard | Running totals on `matches`, checked in tests against a full recount |
| Restart | Current state rebuilt from at most about 250 balls |
| `battingTeam`, `description`, `result` on the last ball | Worked out from stored fields, so not stored twice |

**Estimated size by 31 Jan:** about 1.35 million balls. From the column types above, a row with a 100-character line takes about 235 bytes, so the table is about 320 MB and its main index about 40 MB. Commentary updates leave some dead space, so we plan for 360 to 475 MB. This is a calculation. A local measurement on 24 Dec gave 274 bytes a ball with commentary, about 371 MB in all, but 472 bytes straight after one bulk update of every line, so it was measured again on 26 Dec with the built worker: 312 bytes a ball in unwatched batches, about 421 MB in all, and 246 bytes while watched. Supabase's limit is 500 MB. **No stored ball is deleted.** Size is checked weekly, with a warning at 400 MB. What to do at that point would be a new decision, not an automatic clean-up.

---

## 5. Architecture

```mermaid
flowchart LR
  CS[Cricsheet files] -->|developer script, once| CAL[Probability table]
  CAL --> SIM[Live simulator]
  SQ[Fictional squads] --> SIM
  T[Timer: every 2.5 s] --> PIPE[Ball pipeline]
  PIPE <-->|state in, one delivery out| SIM
  PIPE -->|one transaction| D[(Postgres)]
  PIPE -->|after commit| HUB[WebSocket hub]
  HUB --> APP[Web app: Live and Replay]
  APP --> API[REST API]
  API --> D
  API --> AI[Gemini, local fallback]
  D -.->|balls without a line| CW[Commentary worker]
  CW -.-> AI
  CW -.->|line, sent later| HUB
```

| Part | Job |
|---|---|
| Calibration script | Turns Cricsheet files into a small probability table. Never runs on the server |
| Live simulator | A pure function: seed, position and match state in, one delivery out. No clock, network or database, so thousands of matches can be tested quickly |
| Timer | Starts the next ball 2.5 s after the last one's stored time |
| Ball pipeline | The only code that writes balls |
| WebSocket hub | Sends messages and handles reconnects |
| Commentary worker | Finds balls without an AI line, asks Gemini, checks and saves each line. Separate from the ball pipeline |
| AI module | Calls Gemini for moderation, Ask and commentary, with limits and fallbacks |

`demo` and `sandbox` use exactly the same code. They differ only in seed, scenario and whether a new match follows.

**The ball transaction**

1. Lock the `matches` row. If its `last_seq` isn't what this server expects, stop, reload the state, and send any balls this server missed.
2. Ask the simulator for the next delivery.
3. Raise `last_seq`, insert the ball and update the score. If it starts an over, that over is now locked.
4. If it ends an over, or the innings ends during one, score that over's `pending` predictions.
5. If it ends an innings, void predictions for overs that never started, and make innings 2 active with its target.
6. If it ends the match, save the result, create the next match cycle and reset the score. `last_seq` continues.
7. Commit, then broadcast.

This provides:

- **One generator:** if two run, only one passes step 1 for each ball. Render keeps the old and new servers running together for about a minute during deployment, so this will really happen.
- **Exactly-once scoring:** a ball can't be stored twice, and only `pending` predictions are scored.
- **Fair locking:** saving a prediction takes a shared lock on the same row, so it lands before the over starts or is refused.
- **Crash safety:** everything commits together, and play resumes from the stored state.

### Database backup and recovery

**Status: restore passed on 26 Dec.** Two backups of the live database were restored on a PC, and all 18 comparisons matched. **Not rehearsed:** moving a backup to a new live database.

We don't rely on provider backups, so we make our own. Backups contain emails and password hashes: they stay on your PC, in a folder that Git ignores.

**Routine:** one export a day, and one before every deployment. Exports count towards the database provider's 5 GB monthly bandwidth, so after a first full export, `balls` are exported **incrementally**:

1. Each export starts right after the last ball in the **last successful** backup, however long ago that was. It starts earlier if older balls were still waiting for an AI line then, so late lines are included.
2. The other six tables are small and are exported in full. Everything is read from one consistent snapshot.
3. The file counts as successful only when its row counts and checksum match and its balls join the previous file with no gap. Only then does the starting point move. A failed or missed day is covered by the next export.

Restoring loads the files in order, with newer rows replacing older ones. A normal day adds about 8 MB. The fresh database at submission starts a new series.

**Unexpected loss:** restore the latest backup, raise `last_seq` well beyond any number already sent, and start a new match. `seq` still only increases, but everything since the last successful backup is lost. That is up to one day if the daily backups are succeeding, and more if they aren't.

**Rehearsal:** on 26 Dec, restore the routine backups to Postgres on your PC and compare the row counts, highest `seq`, leaderboard and last score with the live database. The time taken and the result go in the README. If it fails, the plan is fixed and the rehearsal is repeated.

---

## 6. Plan

All mandatory features are due by **26 Dec**. Dates are checkpoints, not effort estimates.

| Date | Work | Done when |
|---|---|---|
| **23 Dec** (evening) | Repo, first commit, schema, auth, roles | Auth tests pass locally |
| **24 Dec** | Ball size measured, then O1 decided. First free deployment, live simulator with guessed probabilities, pipeline, WebSocket, reconnect, scoreboard | **50 clients pass on the live link**; Gemini trial picks the commentary batch size and measures delay and token use; size per stored ball measured locally before O1 is decided; bandwidth and compression tests run, including WebSocket compression. A failure is recorded as an open problem |
| **25 Dec** | Predictions, leaderboard, chat, moderation, **commentary** | Locking, scoring, chat-limit, late-commentary and batch-size tests pass; balls on the live link receive AI lines |
| **26 Dec** | Ask, Replay, calibration, interface states, README, ARCHITECTURE, routine backups and a rehearsed restore | All contract tests pass live; a restore matches the live database |
| **Then** | Offline scorecard bonus, fixes | Works on a phone with the network off |

The probabilities of 24 Dec were guesses, so that calibration didn't delay realtime work. They were replaced on 26 Dec.

If work slips, the order of cuts is **open (O3)**. Nothing is cut unless the deadline forces it. Don't cut AI commentary, the 50-client test, locking tests, documentation, or what M7 requires: mobile layout, loading, empty and error states, and keyboard and screen-reader basics. "Visual polish" means only what goes beyond those.

Read each day's code and note what broke, because the walkthrough asks about both [O].

---

## 7. Risks and assumptions

| Risk | Response |
|---|---|
| Four days of work, with 25 and 26 Dec carrying the most | Cut only if the deadline forces it, in the order decided in O3 |
| **50 clients request `since=0` after days of history** | The contract is met, but it is slow and could use up the month's bandwidth (3.5). Start fresh at submission, measure compression, and ask the organisers which `since` their test uses |
| **Free hosting sleeps, restarts or is too slow** | No free fix is guaranteed. Load test on 24 Dec, and report the result |
| **Supabase pauses the project, or it is lost** | A running match keeps it active. Our own daily backups. A restore to a PC passed on 26 Dec. Moving a backup to a new live database is **not rehearsed** |
| **Other services use up the shared Render hours** | All five are suspended from 1 to 31 Jan (O2); check hours weekly |
| Database reaches its storage limit | Warning at 400 MB, then a decision. No automatic deletion |
| **The free Gemini quota is too small for every ball** | Larger batches if the trial allows; otherwise a growing queue, reported as an unmet requirement (3.11) |
| Google changes or removes the free quota | Marked fallbacks continue; the README says so |
| **Bandwidth passes 5 GB and the service is suspended** | Compressed responses, small incremental exports, weekly check of Render's usage page, and large-history tests run locally |
| An organiser test predicts a later over than the next | Refused, by your rule. `currentOver + 1` always works except in over 20 |
| Tests expect other status codes or fields | Contract names stay exact; we only add fields |
| AI quota runs out | Fallback lines, local moderation and keyword answers continue; the commentary queue catches up later |
| A restart pauses play for a few seconds | Resume automatically; avoid deploying after submission |
| Full history grows to about 545 to 683 MB per client by 31 Jan, before compression | Reusable compressed blocks (3.3), **untested on Render**. Locally they were about 9 times smaller, which would make a full download roughly 70 MB. About 70 of those would use the whole 5 GB, so downloads over about 10 MB are limited per IP. A test with more than 30 full downloads from one address would then get 429. The database starts fresh just before submission |

**Assumptions:** organiser tests create their own fan accounts, and measure 1 s from the server sending a ball or between clients.

**What breaks first at 100,000 fans** (a walkthrough question [O]): one Node process can't send every ball to that many sockets. Next come mass reconnects, then scoring inside the ball transaction. The remedy is several WebSocket servers sharing balls through Redis, a memory cache of recent balls, and separate scoring.

---

## 8. Testing

Rules get unit tests; the pipeline and locking are tested against real Postgres. Contract tests take a URL, so the same tests run against the live link.

| Area | Key tests |
|---|---|
| Auth | Wrong password, duplicate email, 11th failed login for one email from one address gets 429, while other emails, and the same email from another address, still work; a forged address header is ignored; `role` ignored at signup, 401 and 403 on `simulate` |
| Contract | Every path, status, error code, field and type in 3.3 to 3.5; the seed never appears in any response or log |
| Realtime | **50 clients on the live link for 5 minutes: every ball, in order, within 1 s.** Repeated during 50 sign-ups |
| History to live | Balls released during a history send, and at the exact moment of switching: none missing, repeated or out of order. A queue over 1,000 is handled |
| Reconnect | Clients dropped at random, including during innings and match changes: no gaps or repeats |
| `since` | WebSocket and REST return the **same balls** for 0 (everything, from `seq` 1) and for N, across match boundaries. Missing: live only over WebSocket, everything over REST. Beyond latest and invalid. REST with and without `limit`; with and without gzip; `seq` is a number, never text |
| Long histories | 50 clients with `since=0` at 1 and 7 days of history: every ball from the first, in order, then live; other fans still within 1 s. **Run locally**, because one 7-day run would send 4.9 to 6.1 GB |
| Live and Replay | Replay paused, sped up and moved while live balls continue; return to Live shows the latest ball; a drop during Replay recovers the live feed |
| Match history | Compared with a count of the balls as they were bowled: none, 3 and 23 matches, a tie, all out, `sandbox`; no seed or match number |
| Match cycles | Result saved, new match starts within 3 s, `seq` continues, old balls still available, each match has a new seed |
| T20 rules | All out, 20 overs, target passed mid-over, tie, wides, no-balls, free hit, free hit carried over by a wide or no-ball, bowler limits; `overs` text |
| Prediction locking | Submissions as an over starts; only the next over accepted; over 1 of each innings; over 21 gets 400 |
| Prediction results | After the last ball of a match, a prediction for its final over is returned with its points, both by default and by `matchStartSeq`; older matches by `matchStartSeq`; unknown value gets 404; never another fan's |
| Prediction uniqueness | 20 identical requests at once store one; the same over in the next match is separate |
| Scoring | Totals 0, 5, 6, 10, 11 against each bucket; short overs; void overs; repeated processing changes nothing |
| Leaderboard | Ties, exact-prediction order, totals across matches; matches a recount |
| Chat | Sixth message gets 429: sent together, and one after another with moderation responding instantly, at just under 2 s and timing out; abuse gets 422 and reaches nobody; AI timeout and no quota: local rules decide and are recorded as `local` |
| Ask | About 30 questions, including unanswerable, manipulative and "who will win" ones; every number matches the data; `answerSource` is correct |
| Commentary | With quota available, every ball gets an AI line, watched or not; delay measured against the targets in 3.11; wrong numbers, players or events are rejected; ball timing is the same with AI on, slow and off; fallbacks are marked and later replaced |
| Commentary queue | Server stopped before, during and after a Gemini call: every ball ends with exactly one line; two workers at once don't save or send duplicates; outages recover; a ball rejected 5 times doesn't block others; a fan who was offline gets the missed lines |
| AI limits | Requests per minute, tokens per minute and requests per day are each respected; many joins and reconnects cause at most one join request a minute; a timed-out batch is halved; retries stop at their reserve. Using up one feature's share switches only that feature to its fallback; fallbacks are never labelled AI; with no API key the match still runs; emails and phone numbers never reach Gemini |
| Simulator | Same seed gives the same match; different seeds differ; 1,000 matches finish legally and meet the accuracy target; extreme chases stay within limits; no real player names |
| Restart | Server stopped mid-over and at a match change: the rebuilt state equals the uninterrupted one. Two servers at once: one continuous stream. Free plan: wakes and resumes after sleeping |
| Backup and restore | A restore from the incremental files matches the live database, including after a skipped day, a failed export and late AI lines; restoring an older backup never lowers `seq` |
| Player figures | Every player in 200 simulated matches against a separate count, at the end and part of the way through; the panel by keyboard, with axe, at 360 px and offline |
| Offline scorecard | In a real browser: after an offline reload the scorecard matches the server's; first visit offline; a server that is waking up; reconnecting with no ball missing or repeated; an update replaces the old version; blocked and full storage; no token or API reply in any cache; axe offline |
| Interface | 360 px and desktop widths, keyboard only, automated accessibility check, one real phone |

### Evidence required

Nothing here counts as validated until its last column says **Passed**, with a date and the measured numbers. Local results don't count as results for the deployed system.

| Claim | Before implementation (not validation) | Passes when | Status |
|---|---|---|---|
| Compressed full history works on Render | Throwaway local prototype only | On the deployed service with 241,920 test balls: every ball arrives once and in order; meanwhile 50 clients still get live balls within 1 s; memory stays under 512 MB; the first full download after a restart is timed, and a real browser and Node both read the whole response | **Not run** on Render. On this PC on 26 Dec, with 241,920 balls: 134.4 MB became 13.3 MB; the first download took 3.3 s, and later ones 0.04 s; live balls reached 50 clients within 121 ms; Node and Edge read it all. With 1,350,000 balls and two downloads at once: 750.8 MB became 74.1 MB in 18.8 s, live balls arrived within 16 ms, and memory peaked at 338 MB with Node's heap limited to 256 MB. On the live link on 26 Dec, one download of only 22,140 balls passed: every ball once and in order, 680,683 bytes in 4.8 s, with live balls at most 2.61 s apart |
| Late commentary reaches clients after its block was compressed | Throwaway local prototype only | Lines are added to the first, a middle and the newest block, including during a download. The next full download contains each line on the right ball, with no ball missing or repeated. Connected clients get one `commentary` message per line, and a client that was offline gets the line after reconnecting | **Download part passed** on this PC on 26 Dec: lines added to the first, a middle and the newest block, also during a download, were on the right balls in the next one, with none missing or repeated. **Not run** on Render |
| Bandwidth stays under 5 GB a month | None | Usage is measured over at least an hour with no visitors and an hour with 10, from Render's usage page. The monthly projection, plus 20 full downloads, is under 5 GB. The same test includes traffic to and from Supabase | **Not run.** Only a total is known: about 151 MB on Render from 24 to 27 Dec, load tests included |
| Slow moderation can't let a sixth message through | Throwaway simulation of the rule only | Bursts of six, sent together and one after another, with moderation delays of 0, 1 and 1.9 s, a timeout and an AI error. The sixth always gets 429 and reaches nobody, the first five are handled normally, and sending works again after `Retry-After`. Repeated on the live link. Responses over the 2.5 s target are reported | **Partly passed** on 26 Dec. On this PC, with a simulated Gemini: all of it. On the live link: six messages one after another, twice, and the sixth got 429 and reached nobody. Slowest response 2.94 s and 2.36 s. **Not run** on the live link: six sent together |
| Commentary batch size | Trial on 26 Dec, from a home computer | 20 batches in a row of the chosen size finish within 90 s with every line present | **Passed** for 500 on 26 Dec: 20 of 20, slowest 28.1 s, no line missing. 1,000 failed: one batch of 20 got HTTP 503 twice, and three took over 45 s. Not yet repeated from Render |

**When each is tested:** compression and bandwidth on 24 Dec; the chat limit, late commentary and batch size by 25 Dec, once commentary and moderation exist. A failure changes the design and this document before the item is called done.

---

## 9. Submission checklist

- [x] Repo public, with genuine commits spread across the build days
- [x] No secrets in the repo or its history. The two demo logins in the README are public on purpose
- [ ] Live link works in a private window, on a phone and after 30 idle minutes
- [ ] Contract and 50-client tests pass on the live link
- [x] README: setup, `.env.example`, fan test login, feature status, AI usage log
- [x] ARCHITECTURE.md: diagram, data model, trade-offs
- [x] Cricsheet credit in place
- [x] Admin login in the README, because the submission form has no private field
- [x] Three-line description
- [x] No payment method on Render and no billing on the Gemini project
- [x] README states every limitation in section 1, with measured results
- [ ] Account limits in section 1 filled in
- [x] A restore from the routine backups passed
- [x] O2 decided, and O3 if work slipped
- [x] Every row of "Evidence required" passed, or reported in the README as a limitation
- [x] AI commentary share and delay measured on the live link
- [x] Chat shows the AI processing notice
- [x] Gemini eligibility checked, and any notice it calls for added
