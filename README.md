# Krikbuzz Live

A real-time cricket broadcast and match intelligence web application built for **India AI Open Round 2**.

> **Status:** Day 4 Complete — PostgreSQL transactional cricket scoring engine, automatic demo match simulator, shared HTTP + native `ws` WebSocket hub with sequence replay, over predictions & leaderboard, rate-limited fan chat with fail-closed Gemini moderation, durable outbox AI ball commentary, DB-grounded Ask the Match assistant, and full React Match Centre integration.

---

## Tech Stack

- **Frontend:** React 19, Vite 8, JavaScript, Tailwind CSS v4 (`@tailwindcss/vite`), React Router v7, Axios, Lucide React, Native browser WebSocket API
- **Backend:** Node.js (`v26.12.0`), Express 5 (CommonJS), `http.createServer(app)`, Helmet, CORS, dotenv, Native WebSocket (`ws`), JWT (`jsonwebtoken`), `bcryptjs`
- **Database:** PostgreSQL (`18.4`), Prisma ORM (`prisma` + `@prisma/client` + `@prisma/adapter-pg`), `pg`
- **AI Integration:** Google Gemini API (`@google/genai`, `gemini-2.5-flash`) for fail-closed chat moderation, asynchronous outbox ball commentary, and retrieval-grounded match Q&A

---

## Repository Structure

```text
krikbuzz-live/
├── client/                              # React + Vite + Tailwind CSS v4 frontend
│   ├── .env.example                     # Frontend API/WS URL template
│   └── src/
│       ├── components/                  # Navbar, Layout, LiveBadge, BallBadge, PredictionPanel, LeaderboardCard, FanChatPanel, AskMatchPanel
│       ├── hooks/
│       │   └── useMatchSocket.js        # Single shared WS + REST hydration/replay/event multiplexer
│       ├── pages/                       # HomePage, MatchCentrePage, LoginPage, SignupPage
│       ├── services/
│       │   └── api.js                   # Axios client, auth storage, WS URL builder
│       └── utils/
│           ├── scoreboardState.js       # Scoreboard, commentary, chat merge & prediction lock helpers
│           └── scoreboardState.test.js  # Frontend unit tests (5 tests)
├── server/                              # Node.js + Express 5 (CommonJS) + Prisma backend
│   ├── .env.example                     # Backend environment variable template
│   ├── prisma/
│   │   ├── migrations/                  # Prisma PostgreSQL migrations (4 migrations)
│   │   ├── schema.prisma                # PostgreSQL database schema
│   │   └── seed.js                      # Idempotent demo match + optional ADMIN seeder
│   ├── prisma.config.js                 # CommonJS Prisma CLI configuration
│   ├── scripts/                         # wsLoadTest.js, testModerationLive.js, testCommentaryLive.js
│   ├── src/
│   │   ├── config/                      # env.js (dotenv) & prisma.js (pg.Pool + PrismaPg)
│   │   ├── controllers/                 # healthController, authController, matchController
│   │   ├── middleware/                  # authenticate, authorizeRole, validateRequest, errorHandler
│   │   ├── routes/                      # healthRoutes, authRoutes, matchRoutes
│   │   ├── services/                    # authService, matchService, scoringService, predictionService, chatService
│   │   ├── simulator/                   # MatchSimulatorManager (automatic & admin-controlled)
│   │   ├── websocket/                   # WebSocketHub (/ws?matchId=...&since=...)
│   │   ├── ai/                          # moderationService, commentaryService, commentaryWorker, askMatchService
│   │   ├── utils/                       # AppError, jwt, rateLimiter (bounded sliding window)
│   │   ├── app.js                       # Express 5 application configuration
│   │   └── server.js                    # http.createServer(app) + WS + Simulator + CommentaryWorker
│   └── tests/                           # Automated Node test suites (92 tests / 26 suites)
├── docs/
│   ├── ARCHITECTURE.md                  # System components, scoring transactions, simulator, and replay handoff
│   ├── DATABASE.md                      # PostgreSQL schema, ERD, constraints, and verification SQL
│   ├── API.md                           # REST API & WebSocket protocol specification
│   ├── PREDICTIONS.md                   # Prediction locking, scoring rules, and leaderboard API
│   ├── ASK_MATCH.md                     # Retrieval-grounded Ask-the-Match assistant architecture
│   ├── TESTING.md                       # Test suites, browser UI checks, and commands
│   └── PERFORMANCE.md                   # 50-client WebSocket load test & latency report
├── DEVELOPMENT_LOG.md                   # Day-by-day engineering log
└── README.md
```

---

## Prerequisites

- **Node.js** v20+ (verified on `v26.12.0`)
- **npm** v10+ (verified on `11.20.0`)
- **PostgreSQL** 16+ (verified on `18.4`)
- **Git**

---

## Installation & Local Setup

### 1. Install dependencies

```bash
# Install frontend dependencies
cd client
npm install

# Install backend dependencies
cd ../server
npm install
```

### 2. Configure environment variables

Copy `server/.env.example` to `server/.env` and fill in your local PostgreSQL connection string and secrets:

```bash
cd server
cp .env.example .env
```

Required variables in `server/.env`:
- `DATABASE_URL` — PostgreSQL connection string (e.g., `postgresql://<user>@localhost:5432/krikbuzz_live`)
- `JWT_SECRET` — Secret key for signing `HS256` JWT tokens
- `GEMINI_API_KEY` — Google Gemini API key (for upcoming Day 4 AI features)
- `PORT` — Backend HTTP/WS port (defaults to `5000`; use `5001` on macOS if AirPlay Receiver uses `5000`)
- `CLIENT_URL` — Allowed frontend origin(s) for CORS (comma-separated, defaults to `http://localhost:5173`)

Optional runtime tuning variables (defaulted in [`server/src/config/env.js`](server/src/config/env.js)):
- `SIMULATOR_ENABLED` (default `true`), `SIMULATOR_INTERVAL_MS` (default `3000`)
- `WS_HEARTBEAT_INTERVAL_MS` (default `30000`), `WS_MAX_CONNECTIONS` (default `500`), `WS_MAX_CONNECTIONS_PER_MATCH` (default `200`), `WS_REPLAY_BATCH_SIZE` (default `100`), `WS_MAX_BUFFERED_BYTES` (default `1048576`)

Optional frontend environment overrides (`client/.env` from `client/.env.example`):
- `VITE_API_URL` (default `http://localhost:5000/api`)
- `VITE_WS_URL` (optional; derived automatically from `VITE_API_URL` when unset)

### 3. Apply Prisma Migrations, Generate Client & Seed Database

```bash
cd server
npx prisma migrate dev
npx prisma generate
npm run db:seed
```

---

## Running the Project

### Start the Backend (HTTP + WebSocket Server)

```bash
cd server
npm run dev
```

On startup with PostgreSQL connected and `SIMULATOR_ENABLED` enabled, the backend automatically resumes simulation on match `demo`.

> **macOS Port Note:** On macOS, **AirPlay Receiver** (`ControlCenter`) often listens on port `5000`. In Chromium browsers, port `5060` is also blocked as `net::ERR_UNSAFE_PORT`. Use `PORT=5001` in `server/.env` and `VITE_API_URL=http://localhost:5001/api` in `client/.env` when port `5000` is occupied.

Verify the health endpoint:

```bash
curl http://localhost:5000/api/health
# Expected: {"status":"ok"}
```

### Start the Frontend

```bash
cd client
npm run dev
```

Open the Vite URL in your browser (default `http://localhost:5173`), sign up or sign in to obtain a fan JWT, and open `/matches` for live WebSocket streaming.

---

## Verification & Documentation

```bash
# Backend unit & integration tests (92 tests across 26 suites)
cd server && npm test

# Backend 50-client WebSocket load test
cd server && LOAD_TEST_PORT=5059 npm run loadtest

# Frontend lint, unit tests (5 tests), and production build
cd client && npm run lint && node --test src/utils/scoreboardState.test.js && npm run build
```

See:
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — system components, scoring transactions, simulator, and replay handoff
- [docs/DATABASE.md](docs/DATABASE.md) — PostgreSQL schema, ERD, constraints, and indexes
- [docs/API.md](docs/API.md) — REST endpoints and `/ws` WebSocket specification
- [docs/PREDICTIONS.md](docs/PREDICTIONS.md) — prediction locking, scoring rules, and leaderboard API
- [docs/ASK_MATCH.md](docs/ASK_MATCH.md) — retrieval-grounded Q&A pipeline and anti-hallucination validation
- [docs/TESTING.md](docs/TESTING.md) — complete automated and live browser test verification
- [docs/PERFORMANCE.md](docs/PERFORMANCE.md) — 50-client load test benchmark and latency percentiles
