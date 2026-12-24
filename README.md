# Krikbuzz Live

A real-time cricket match centre: live ball-by-ball scores, over predictions with a leaderboard, fan chat, AI commentary and "Ask the match". The demo plays a continuous series of **simulated** T20 matches between fictional teams.

**Status: early build.** Simulated T20 matches play one after another by themselves, one ball every 2.5 s, and every open page shows each ball as it happens. Every ball is saved in PostgreSQL first, so play continues after a restart, and a page that loses its connection gets the balls it missed. Everything else in the description above is planned.

**Live link:** not deployed yet

## Documents

| File | Purpose |
|---|---|
| [SPEC.md](SPEC.md) | The main document: requirements, decisions, API, database, plan and tests |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Diagram, data model and trade-offs |
| [AI_LOG.md](AI_LOG.md) | Prompts given to the AI assistant, and its responses |

## Feature status

A feature is marked **Done** only once its tests pass on the live link.

| Feature | Status |
|---|---|
| M1 Auth and roles | Not started |
| M2 Live feed and scoreboard | In progress: works locally |
| M3 Realtime and reconnect | In progress: works locally, [load test below](#load-test-local) |
| M4 Predictions and leaderboard | Not started |
| M5 Fan chat and moderation | Not started |
| M6 AI commentary and Ask the match | Not started |
| M7 Mobile interface and accessibility | Not started |
| Bonus: offline scorecard | Not started |
| G1 Redis scaling, G2 innings summary | Not planned |

## Setup

Needs Node 22.12 or later, 24, or 26 (tested with Node 24.11 on Windows 11) and PostgreSQL on the same computer (tested with 17.12).

1. Create two databases, `krikbuzz_dev` and `krikbuzz_test`. **The tests delete everything in the test one.**
2. Copy `.env.example` to `.env` and put your PostgreSQL password in both URLs. Never commit `.env`.
3. Run:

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

### Environment variables

| Variable | Status | Purpose |
|---|---|---|
| `DATABASE_URL` | Required | PostgreSQL connection. Any database that isn't on this computer is reached over TLS, with its certificate checked |
| `DATABASE_CA_CERT` | For Supabase | The database's root certificate, as text |
| `TEST_DATABASE_URL` | Required by `npm test` | A separate local database with `test` in its name |
| `PORT` | Optional | Default 3000 |
| `BALL_INTERVAL_MS` | Optional | Time between balls. Default 2500; the server refuses to start above 3000 |
| `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `GEMINI_API_KEY` | Planned | See SPEC section 3.13 |

### API so far

| Endpoint | Returns |
|---|---|
| `GET /api/health` | `{ "status": "ok" }` |
| `GET /api/matches` | The current match |
| `GET /api/matches/demo/balls?since=&limit=` | Every stored ball after `since`, or at most `limit` of them |
| `/ws?matchId=demo&since=` | WebSocket. Every stored ball after `since`, then live balls. Without `since`, live balls only |

The WebSocket sends only `ball` messages for now, and ignores anything sent to it. It closes with 4400 for an invalid `since`, 4404 for an unknown match and 1001 when the server stops.

## Load test (local)

**Local result only.** Measured on 24 Dec 2026 with the server, PostgreSQL and all clients on one Windows 11 computer. It says nothing yet about the free server or a real network.

50 clients for 5 minutes, 120 balls. 10 clients were cut off at random and reconnected with their last `seq`.

| Check | Result | Limit |
|---|---|---|
| Missing, repeated or out-of-order balls | 0 | 0 |
| First to last client receiving a ball | median 1 ms, 95% 2 ms, maximum 65 ms | 1 s |
| Received after `emittedAt` | median 5 ms, 95% 7 ms, maximum 69 ms | Warning if the median is above 1 s |
| Longest gap between balls | 2.54 s | 3 s |

Balls received while catching up after a reconnect aren't timed. "Received after `emittedAt`" compares two clocks, so against a server on another computer it includes any difference between them. With fewer than 20 clients, half are cut off instead of 10.

## Measured storage

Measured locally on 24 Dec 2026 with PostgreSQL 17.12 and `pg_total_relation_size('balls')`, after 34,560 simulated balls (one day at one ball every 2.5 s, 144 finished matches). The last column multiplies by the 1.35 million balls estimated by 31 Jan.

| `balls`, including its indexes | Total | Per ball | By 31 Jan |
|---|---|---|---|
| As stored now, without commentary | 6.9 MB | 200 bytes | about 270 MB |
| With a 100-character line on every ball, compacted | 9.5 MB | 274 bytes | about 371 MB |
| The same, straight after adding every line in one update | 16.3 MB | 472 bytes | about 637 MB |

The commentary lines were filler text. The third row is a worst case, because one update rewrote every row at once; the real figure depends on how commentary is saved and must be measured again then. `match_cycles` and `matches` took 0.16 MB together.

## Test logins

| Role | Login |
|---|---|
| Fan | Added after deployment |
| Admin | Sent privately with the submission, never stored in this repo |

## Known limitations

In this build:

- Delivery probabilities are placeholders, so scores aren't realistic. Player profiles and the required run rate don't affect them yet.
- When a match ends, its final score is on screen only until the next match's details arrive, usually a fraction of a second. The result stays until the next ball.
- A page notices a lost connection only when the browser does. If a network fails silently, that can take a while.
- Clients catching up each read history from the database. The shared history blocks in SPEC 3.5 aren't built.
- `POST /api/matches/:id/simulate` and the `sandbox` match aren't built, because they need an admin login.
- The full ball history is sent in blocks but isn't compressed or rate-limited yet.

The project uses only free services, so some requirements can't be guaranteed. SPEC section 1 has the full list. Only storage has been measured so far (above).

- The free server can sleep or restart, which pauses the demo.
- The free AI quota may not cover every ball. Fallback lines are marked and don't count as AI.
- Downloading the full history many times could use up the monthly bandwidth.

## AI usage

- **While building:** Claude Code (Claude Opus 5.6) helped write the specification and these documents. [AI_LOG.md](AI_LOG.md) records prompts and responses from 23 Dec 2026.
- **In the product (planned):** Gemini Flash-Lite for commentary, chat moderation and understanding questions. It never supplies the numbers in "Ask the match" answers.

## Credits

Simulation to be calibrated with data from [Cricsheet](https://cricsheet.org), under the [Open Data Commons Attribution License](https://cricsheet.org/licensing/) (ODC-By 1.0). No Cricsheet data has been downloaded yet.
