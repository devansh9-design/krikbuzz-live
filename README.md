# Krikbuzz Live

A real-time cricket match centre: live ball-by-ball scores, over predictions with a leaderboard, fan chat, AI commentary and "Ask the match". The demo plays a continuous series of **simulated** T20 matches between fictional teams.

**Status: early build.** Complete simulated T20 matches can be played one after another, ball by ball, by clicking a button. Every ball is saved in PostgreSQL, so play continues after a restart. Everything else in the description above is planned.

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
| M2 Live feed and scoreboard | In progress |
| M3 Realtime and reconnect | Not started |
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

Then open http://localhost:3000 and click **Bowl next ball**. The tables and the first match are created at the first start. Stop the server with Ctrl+C; the next start carries on from the last saved ball.

If port 3000 is in use, choose another one. In PowerShell:

```powershell
$env:PORT = 3001; npm start
```

To bowl many balls at once, with or without the server running (temporary, for testing):

```powershell
npm run bowl -- 130
```

Refresh the page afterwards, because it doesn't update by itself yet.

### Environment variables

| Variable | Status | Purpose |
|---|---|---|
| `DATABASE_URL` | Required | PostgreSQL connection. For now, only a database on this computer is accepted |
| `TEST_DATABASE_URL` | Required by `npm test` | A separate local database with `test` in its name |
| `PORT` | Optional | Default 3000 |
| `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `GEMINI_API_KEY` | Planned | See SPEC section 3.13 |

### API so far

| Endpoint | Returns |
|---|---|
| `GET /api/health` | `{ "status": "ok" }` |
| `GET /api/matches` | The current match |
| `GET /api/matches/demo/balls?since=&limit=` | Every stored ball after `since`, or at most `limit` of them |
| `POST /api/dev/next-ball` | Bowls one ball. **Temporary**, until the timer replaces it |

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

- The page updates only when you click or refresh. Balls bowled elsewhere don't appear by themselves.
- Delivery probabilities are placeholders, so scores aren't realistic. Player profiles and the required run rate don't affect them yet.
- When a match ends, the scoreboard moves straight to the next one. The result is shown, but not the final score.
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
