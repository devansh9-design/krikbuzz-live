# Krikbuzz Live

A real-time cricket match centre: live ball-by-ball scores, over predictions with a leaderboard, fan chat, AI commentary and "Ask the match". The demo plays a continuous series of **simulated** T20 matches between fictional teams.

**Status: early build.** One simulated innings can be played ball by ball, by clicking a button. Everything else in the description above is planned.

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

Needs Node 22.12 or later, 24, or 26 (tested with Node 24.11 on Windows 11). No database or `.env` file is needed yet.

```
npm install
npm test
npm run build
npm start
```

Then open http://localhost:3000 and click **Bowl next ball**. Stop the server with Ctrl+C. The match is held in memory, so each start begins a new innings.

If port 3000 is in use, choose another one. In PowerShell:

```powershell
$env:PORT = 3001; npm start
```

The delivery probabilities are placeholders for now, so the scores aren't realistic yet.

### Environment variables

Only `PORT` is used so far, and it is optional. The variables below are planned. `.env.example` will be added with the first feature that needs one, and the full list is in SPEC section 3.13.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Postgres connection |
| `JWT_SECRET` | Signs login tokens |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Creates the admin account at startup |
| `GEMINI_API_KEY` | Turns on AI features. Without it, marked fallbacks are used |

Never commit a real `.env` file.

## Test logins

| Role | Login |
|---|---|
| Fan | Added after deployment |
| Admin | Sent privately with the submission, never stored in this repo |

## Known limitations

The project uses only free services, so some requirements can't be guaranteed. SPEC section 1 has the full list. Nothing has been measured yet; results will be added here.

- The free server can sleep or restart, which pauses the demo.
- The free AI quota may not cover every ball. Fallback lines are marked and don't count as AI.
- Downloading the full history many times could use up the monthly bandwidth.

## AI usage

- **While building:** Claude Code (Claude Opus 5.6) helped write the specification and these documents. [AI_LOG.md](AI_LOG.md) records prompts and responses from 23 Dec 2026.
- **In the product (planned):** Gemini Flash-Lite for commentary, chat moderation and understanding questions. It never supplies the numbers in "Ask the match" answers.

## Credits

Simulation to be calibrated with data from [Cricsheet](https://cricsheet.org), under the [Open Data Commons Attribution License](https://cricsheet.org/licensing/) (ODC-By 1.0). No Cricsheet data has been downloaded yet.
