# Krikbuzz Live: architecture

**Status: built.** That includes the simulator, calibrated from Cricsheet data, the timer, the ball pipeline with scoring, the WebSocket hub for balls and over results, the page with its six views, login form and offline scorecard, predictions and leaderboard, moderated chat, AI commentary, Ask the match, accounts and roles, the admin-only `sandbox` match, the `matches`, `match_cycles`, `balls`, `users`, `predictions`, `chat_messages` and `ai_usage` tables, the REST endpoints listed in the README, and our own backups. The README's feature table lists the known limits of M3 and M5.

[SPEC.md](SPEC.md) is the main document. This file explains how the system fits together and why. If the two disagree, SPEC.md is right and this file needs fixing.

## Overview

One Node service serves the web app, the REST API and the WebSocket. Postgres stores everything that must survive a restart. A simulator creates one cricket delivery every 2.5 s, and every connected fan receives it.

| Layer | Choice |
|---|---|
| Server | TypeScript, Node, Fastify, `ws` |
| Database | Postgres on Supabase's free plan, Singapore, over TLS with certificate checking |
| Web app | React, built with Vite |
| AI | Gemini `gemini-3.5-flash-lite`, free tier only |
| Hosting | Render free plan, Singapore |

## System diagram

```mermaid
flowchart LR
  CS[Cricsheet files] -->|developer script, once| CAL[Probability table]
  CAL --> SIM[Live simulator]
  SQ[Fictional squads] --> SIM
  T[Timer: every 2.5 s] --> PIPE[Ball pipeline]
  PIPE <-->|state in, one delivery out| SIM
  PIPE -->|one transaction| D[(Postgres)]
  PIPE -->|after commit| HUB[WebSocket hub]
  HUB --> APP[Web app: six views]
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
| Live simulator | Pure function: seed, position and match state in, one delivery out |
| Timer | Starts the next ball 2.5 s after the last one's stored time |
| Ball pipeline | The only code that writes balls |
| WebSocket hub | Sends live messages and recovers missed balls |
| Commentary worker | Finds balls without an AI line, asks Gemini, checks and saves each line |
| AI module | Calls Gemini for commentary, moderation and Ask, with limits and fallbacks |

## How one ball travels

1. The timer fires, and the pipeline locks the match's row in the database.
2. The simulator returns the next delivery.
3. In the same transaction, the pipeline saves the ball, updates the score, and scores predictions if an over ended. If the match ended, it also saves the result and creates the next match.
4. After the commit, the hub sends the ball to every fan. Commentary is still empty at this point.
5. Later, the commentary worker gets a line from Gemini and sends it as a separate message.

The row lock means two servers can't both write the same ball. Saving a prediction takes a shared lock on the same row, so it either lands before the over starts or is refused.

## How a delivery is simulated

1. `scripts/calibrate.mjs` made `src/server/calibration.ts` once, on a developer's computer. The server reads only that file.
2. `src/server/outcomes.ts` takes the phase's chances and multiplies them by up to four adjustments: the batter's, the bowler's, wickets in hand and required rate. `src/server/probabilities.ts` keeps them within fixed limits. The script uses the same code.
3. The adjustments were fitted together, so a weak batter who comes in when few wickets are left isn't marked down twice.
4. `src/server/profiles.ts` gives each player their type's figures with a variation of at most 5%, which depends only on the name.

**A match in progress carries on when the table changes.** It is rebuilt from its stored balls and the rules, never by drawing them again. That needs the squads' names, order and bowlers to stay the same, and they did.

## How a prediction is scored

- **One rule** says which over is open: `openOver` in `src/shared/predictions.ts`. The server and the page both use it.
- **Saving** takes a shared lock on the match row, checks that rule, then inserts. The database's unique constraint refuses a second pick.
- **Scoring** happens in the same transaction as the over's last ball, and changes only `pending` predictions. So the ball and its points are saved together or not at all.
- **Other servers' overs.** During a deployment, the server from before predictions can bowl an over without scoring it. Each server therefore also settles older pending predictions, at startup and whenever it sees an over end. It remembers how far it has settled, so it reads only the index entries after that.
- **`over_result`** goes to live clients right after the over's last ball, on every server. It has no `seq` and isn't stored, so a client can miss it. The page therefore reloads its predictions and the leaderboard when it opens, on login, after a reconnect and whenever it sees an over end, spread over 1 s.

## How a chat message travels

1. The server checks the login, the match, the text and the fan's limit. A message counts towards the limit from its arrival until 10 s after its response is sent, so slow moderation can't let a sixth one through.
2. The local word list decides first, in `src/server/word-list.ts`. Then `src/server/moderation.ts` asks Gemini, for at most 2 s. If Gemini is slower or fails, the local rules decide, and the message is stored as `local`. On 26 Dec that happened to 1 of 10 clean messages in the last live check, judging by response times.
3. The message is saved once, with the decision. Only then does it take a database connection, so waiting for Gemini never holds one.
4. If it is visible, the hub sends it to every open client. It has no `seq`, and isn't counted among a client's unsent balls.

- **The AI module** (`src/server/ai.ts`) is the only code that calls Gemini. It takes instructions, untrusted input and an answer format, and never throws. `src/server/ai-quota.ts` holds the shared limits a minute and each feature's daily share. Commentary and Ask use both.
- **Commentary lines** are asked for in `src/server/commentary.ts`, many balls at a time, and matched to balls by label only. `src/server/commentary-check.ts` checks each against its own ball. The worker is described below.
- **The message is data.** It is sent as a JSON field in the user turn, apart from the instructions, and only the answer's `decision` field counts.
- **The page** loads the last 50 messages each time its connection opens, never before, so nothing can fall between the two. It merges them with live ones by `id`.
- **Balls don't wait for chat.** Saving a message makes PostgreSQL lock the match row's key. The ball takes `FOR NO KEY UPDATE`, which doesn't conflict with that.

## How a ball gets its commentary

`src/server/commentary-worker.ts` runs beside the match and shares only the database with it. The queue is the `balls` table itself: every ball without an AI line and with fewer than 5 rejections. So a restart loses nothing.

1. **Reserve.** It sets `commentary_retry_at` on up to 500 waiting balls, newest first, skipping any that another server has reserved. If a server dies, the reservation ends by itself after 2 minutes.
2. **Count.** One statement adds the request to `ai_usage`, unless that part of the day's quota is used up. This happens before sending, so restarts and two servers can't overspend.
3. **Ask.** No database connection is held while waiting for Gemini.
4. **Save.** Accepted lines are saved only where the ball has no AI line yet. Rejected and missing ones count against the ball.
5. **Tell.** The hub sends the saved lines as `commentary` messages. A client that is still catching up gets them after its balls.

- **Two loops:** one asks every 30 s for matches that are being watched, the other every 20 minutes for everything. What doesn't fit in one scheduled batch uses the retry part of the quota.
- **Failures:** after a timeout or an unusable answer, the next batch has half as many balls. The pause between tries doubles, from 15 s up to 30 minutes, for both loops together.
- **Fallbacks** come from a third loop, which works without a key (`src/server/commentary-fallback.ts`).
- **The page** (`src/web/commentary-feed.ts`) puts each line on the ball with that `seq`. After a reconnect, and for lines missing for 55 s, it reads the last 30 balls again, at most once a minute. `src/web/Commentary.tsx` shows them in a scrolling list, and keeps the ball being read in place when balls or lines are added.

## How a question gets its answer

1. The server checks the login, the match, the question and the fan's limit, then reads the current match's teams.
2. It counts the request in `ai_usage`, then asks Gemini to pick a query, for at most 4 s (`src/server/ask.ts`). No database connection is held meanwhile. If there is no usable reply, keywords pick instead, or refuse.
3. It reads the match and its balls in one statement, so the score and the balls belong together even if a new match has just begun.
4. `src/server/ask-words.ts` checks the pick against the question's own words. A player, over or innings that the fan didn't name isn't accepted.
5. `src/server/ask-facts.ts` counts from the balls and fills in a template.

- **The cost:** each question reads up to about 250 balls. Counting in SQL would send less data, but the rules would then be written twice.
- **The page** (`src/web/Ask.tsx`) loads the one ball at `asOfSeq` to show the over at which the answer was correct.

## How the ball gets its database connection

The pool has 5 connections. Each match centre's timer uses one at a time. Everything else shares a limit of 3 (`src/server/limit.ts`), and at most 2 of those may be saving predictions, because each save locks the match row. All 5 are opened at startup and stay open: in an early local test with 500 predictions at once, a ball that had to open its own connection waited 0.8 s.

## How a reconnecting fan gets missed balls

The client connects with the last `seq` it received. The server then:

1. queues new live balls for that socket **before** reading any history;
2. sends the stored balls after that `seq`, in order;
3. sends the queued balls, skipping any already sent;
4. switches to live in the same uninterrupted step.

Every ball is saved before it is broadcast, so it is in the history, the queue, or both. If it is in both, it is sent once. `since=0` works the same way, starting from the very first stored ball.

**Clients that catch up together share the work** (`src/server/catch-up.ts`). Stored balls are read in blocks of 500 and turned into ready messages once, however many clients need them.

- **At most 8 MB** of blocks are kept for each match centre, and the least recently used go first. The rules for keeping and dropping them are the same as for downloads (`src/server/blocks.ts`): a changed line drops its block, and nothing is kept for the first 3 minutes.
- **The newest block isn't full yet.** A shared copy of it is used only if it reaches the last ball published before the client asked. Later balls are in that client's queue.
- **Clients take turns.** A shared block is ready for all of them at the same moment, so they send it one after another, and a live ball can go out in between.

Balls carry no score, so the page works it out from the current match's balls. The function it uses, in `src/shared/scoreboard.ts`, is also the one the server uses for the stored score, so there is one set of scoring rules.

## How the full history is downloaded

`GET .../balls` without `limit`, from the first ball, uses compressed blocks that every download shares (`src/server/history.ts`).

1. Block 0 has `seq` 1 to 500, block 1 the next 500, and so on. A full block is read and compressed when it is first needed, on zlib's own threads, so a live ball doesn't wait for it. Downloads that need the same block at once share the work.
2. `src/server/gzip.ts` joins the blocks into one gzip stream, with one header and one checksum. The checksum of the whole is worked out from each block's, so nothing is read twice.
3. The balls after the last full block are read and compressed for every download.
4. A client that doesn't accept gzip gets the same blocks, unpacked one at a time.

- **Changed lines:** the commentary store reports every line it saves, and only that ball's block is dropped. If a save fails, the line may still have been stored, so that block isn't kept for a minute.
- **Deployments:** another server's lines aren't reported here, so nothing is kept for the first 3 minutes. Each full download then reads the whole history from the database again.
- **Memory:** at most 48 MB of blocks are kept for each match centre, and the least recently used go first. If a whole history didn't fit, every download would push out the blocks that the next one needs first, and nothing would be saved. At about 30 bytes a ball, the 1.35 million balls expected by 31 Jan need about 41 MB, so they fit.
- **Node's own heap** is limited to 256 MB in the `start` script. Otherwise it may keep hundreds of MB of garbage before collecting it, and Render stops a server that passes 512 MB.
- **Slow clients:** the next block is only asked for once the client has taken the last one. When a client leaves, its download stops.
- **WebSocket compression is off, on purpose.** Each ball would be compressed again for every client, on a server with 0.1 CPU, and one ball is too small to shrink much.
- **JS and CSS** are compressed by the build, so the server only picks a file. Other JSON over 1 KB is compressed as it is sent.

## How Replay works

Replay is only a second view in the browser (`src/web/replay.ts` and `src/web/ReplayView.tsx`). The server doesn't know about it.

**The list of matches** (`src/web/MatchPicker.tsx`) comes from one query, `readFinished` in `src/server/store.ts`. It takes the last 20 results from the end of the primary key of `match_cycles`, and counts each match's score from its range of `seq` in `balls`. On this computer it took about 5 ms with 1,012 matches and 241,920 balls. The time doesn't grow with the history, so the result isn't kept in memory.

1. It loads the match from its first ball with `GET .../balls`, at most 300 at a time, and stops at the ball with a `result`.
2. The live feed (`src/web/feed.ts`) runs on unchanged in both views. It passes each live ball and commentary line to the replay, which can't affect the feed. Balls that arrive during a load wait until it has finished, then join if they come next.
3. The score at any position is worked out by `src/shared/scoreboard.ts` from the first ball up to that one, so jumping to an over needs no request.
4. An earlier match ends just before the replayed one starts. The replay reads backwards from there until it finds the `result` before that match. One chosen from the list has a known first and last `seq`, so exactly those balls are requested.

After a reconnect, the feed recovers from its own last `seq`, and the replay rereads only its lines that are missing. If the database was restored, the replay starts again with the current match, because the replayed balls may be gone. While another view is open, a replay's timer stops.

## How the views fit together

- **One set of feeds.** `src/web/App.tsx` starts the WebSocket, chat, results and commentary once, above all six views. Changing the view can't restart them.
- **The address decides** which view shows (`src/web/views.ts`), so links and Back need no router library.
- **Hidden, not removed.** All views stay on the page with the `hidden` attribute. That keeps typed text and state, at the cost of rendering views nobody sees, which is small at one ball every 2.5 s.
- **The scorecard** is a pure function, `src/shared/scorecard.ts`. It counts the feed's balls again after each one, at most about 250, and takes its totals from the same rules as the live score.
- **Focus** moves to the new view's heading. The page's one announcement line (`src/web/announcement.ts`) changes only for wickets and results.
- **Colours** are CSS variables in one place, with a second set for dark devices. The green board and its black tiles are the same in both.
- **One board** (`src/web/Score.tsx`) serves Live and Replay. Its figures come from the same summary and scorecard functions as before.
- **The score bar on Live** lies over the page, so that showing it moves nothing.

**Player figures:** `src/web/player-figures.ts` takes a player's lines from the shared scorecard and adds dot balls, extras and runs by over from the same balls. `src/web/PlayerPanel.tsx` shows them in the browser's own modal dialog, which keeps the focus inside. Names are buttons only inside a `PlayerPanel`, so Replay shows them as plain text. If the next match starts while the panel is open, it keeps the match it was opened for.

## How the page works without a connection

- **The service worker** (`src/web/sw.js`) keeps the built files, and nothing else. The build fills in their names and a version made from their contents (`vite.config.ts`), so any change makes a new version. A new version is installed only if the server already serves it, because during a deployment the old server can still answer.
- **Network first for the page.** The host may answer with its own "starting" page while the server wakes up, so the service worker recognises ours by its `application-name`. Cloudflare's check for a human, marked by its `cf-mitigated` header, is let through.
- **Two matches in IndexedDB** (`src/web/storage.ts`), written in one transaction, so they are both new or both old. `src/web/saved.ts` decides what to keep. It only listens to the live feed, so its failures can't reach that feed.
- **The match before the current one** is recognised by its last `seq`, which must be one below the current match's first. So a copy from before a database restore is never offered.
- **One set of components.** A saved match has the same shape as the live one, so Live and Scorecard draw both. `src/web/connection.ts` decides when the saved one stands in.
- **Lost connections are noticed sooner.** The feed now drops its socket when the device says that it is offline. Before, a phone could go on showing "Live", because nothing had closed the socket.

## Accounts and roles

- **Passwords** are hashed with Argon2id, one at a time and on another thread, so a burst of sign-ups can't hold up a ball.
- **Tokens** hold only the user id and the expiry. Every endpoint that needs a login uses one check, which reads the user from the database, so a changed role counts at once. A second check allows only admins.
- **The login limit** is kept in memory, for each email and address together. An attempt counts before its password is checked, so requests sent together can't get past it. A restart clears it.
- **`sandbox`** has its own timer and row lock, and otherwise shares all of `demo`'s code. When its match ends, no other follows. Its timer then checks every 5 s whether another server has started one, because two servers overlap during a deployment.

## How invented statistics are prevented

- **Commentary:** Gemini receives only the stored facts of each ball. A line containing a number, player or event that doesn't match its ball is rejected.
- **Ask the match:** Gemini only chooses which of a fixed list of queries to run. The number comes from the database and the sentence from a template. Anything else is refused, and so is a pick that doesn't fit the question's own words.
- **Fallbacks:** lines and answers that didn't come from AI are marked `fallback` and never shown as AI.

## Data model

```mermaid
erDiagram
  matches ||--o{ match_cycles : plays
  match_cycles ||--o{ balls : contains
  match_cycles ||--o{ predictions : has
  users ||--o{ predictions : makes
  matches ||--o{ chat_messages : has
  users ||--o{ chat_messages : writes
```

| Table | Holds | Key rule |
|---|---|---|
| `users` | Accounts and roles | Email is unique |
| `matches` | One row per match centre, with the current score | `last_seq` only increases |
| `match_cycles` | One row per match played, with its secret seed and result | The seed is never returned or logged |
| `balls` | Every delivery, and its commentary | Primary key is match and `seq` |
| `predictions` | Each fan's picks and points | One per fan, match cycle, innings and over |
| `chat_messages` | Messages and how each was moderated | Only `visible` ones are sent |
| `ai_usage` | Commentary requests sent each Pacific day | One row per day, feature and part of the quota |

A **match cycle** is one complete T20 match inside the permanent `demo` match centre. It is internal and never appears in the API. All columns, constraints and indexes are in SPEC section 4.

## How backups work

`src/backup/` makes our own backups, because the free database plan can't be relied on for them.

- **One moment, read-only:** a backup reads everything in one read-only transaction, so PostgreSQL itself refuses any change, and all tables fit together.
- **Only what is new:** balls never change except for their line. So a backup starts after the last ball of the one before, or at the oldest ball that was still waiting for a line then. The six small tables are saved in full each time.
- **It counts only once checked:** the file is read back and its rows are compared with the database's. Its manifest, with a checksum, is written last. A backup without one is ignored, so the next one covers the same balls.
- **Restoring** checks every checksum, and that no balls are missing between files, before it touches a database. It then loads all balls in order, newer rows replacing older ones, and the small tables from the newest file.
- **Comparing** uses hashes made inside each database, so the balls aren't downloaded. The live match has moved on, so predictions, chat checks and lines that were still open may since have been settled, but nothing else may differ.
- **Seeds** don't fit in a JavaScript number, so rows are passed on as PostgreSQL wrote them.

## Trade-offs

| Choice | Benefit | Cost |
|---|---|---|
| One service, no Redis | Simple to build, deploy and explain | One process limits how many fans can connect |
| Save each ball before broadcasting | No ball is lost on a crash or reconnect | Each ball waits for a database write |
| Scoring inside the ball transaction | Each over is scored exactly once | A very large number of predictions would delay the ball |
| Balls created one at a time from a secret seed | Nobody can look up future overs | A match can't be prepared or cached in advance |
| `since=0` returns the full history | Follows the brief exactly | Large downloads that could use up Render's 5 GB monthly bandwidth, though REST ones are about 10 times smaller compressed |
| Compressed blocks kept in memory | A second full download costs almost no CPU or database reads | About 15 KB for each 500 balls, up to 48 MB for each match centre |
| Commentary written in batches | Has a chance of fitting a free quota | Lines arrive after the ball; the target of 95% within 40 s was **missed** during a backlog on the live link on 26 Dec (83.0%), and met without one (95.7%) |
| Replay runs only in the browser | One fan's replay can't affect another | The browser must load the older balls |
| Six views in one page, no router | Switching is instant and loses nothing | Every view is rendered, even when hidden |
| The page comes from the network first, with a saved copy after 4 s | A new deployment shows at once | On a very slow connection, the old version can open once more |
| Whole matches saved every 3 s, not single balls | One simple write that is all or nothing | About 100 KB is rewritten each time |
| Everything free | No cost | The server can sleep or restart, and AI coverage of every ball isn't guaranteed |

## What breaks first at 100,000 fans

One Node process can't send every ball to that many sockets. Next come mass reconnects, then scoring inside the ball transaction. The remedy is several WebSocket servers sharing balls through Redis, a memory cache of recent balls, and separate scoring. None of that is planned for this build.

## Known limits

SPEC section 1 lists the requirements that free plans can't guarantee, and section 8 lists the evidence still needed. A restore from our own backups matched the live database on 26 Dec 2026, on a PC. Moving a backup to a new live database hasn't been rehearsed (SPEC section 5).
