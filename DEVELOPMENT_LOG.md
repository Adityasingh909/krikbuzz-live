# Krikbuzz Live — Development Log

## Day 1 — Project Initialization (2026-12-21)

### 1. Environment Inspection
Verified local toolchain before creating the monorepo:
- **Node.js:** `v26.12.0`
- **npm:** `11.20.0`
- **PostgreSQL:** `18.4` (Homebrew, running on port `5432`)
- **Git:** `2.52.0`

### 2. Monorepo & Git Setup
- Initialized Git repository in `krikbuzz-live/` (uncommitted working tree awaiting review).
- Created `client/`, `server/`, `docs/`, `README.md`, `DEVELOPMENT_LOG.md`, and `.gitignore`.

### 3. Frontend (`client/`)
- Scaffolded React (`^19.3.1`) + Vite (`^8.4.5`) using JavaScript (`create-vite@9.4.2`, `--template react`).
- Installed and configured `tailwindcss` (`^4.3.5`) + `@tailwindcss/vite` (`^4.3.5`), `react-router-dom` (`^7.18.8`), `axios` (`^1.22.0`), and `lucide-react` (`^1.94.0`).
- Implemented dark-navy broadcast theme with white typography, pulsing green live indicators, gold accents, and mobile-first responsive layout:
  - `Navbar` (responsive mobile drawer + live `/api/health` status check via Axios)
  - `Layout` (shared shell and footer)
  - `HomePage` (hero, featured demo match card, ticker strip, architecture roadmap preview)
  - `MatchCentrePage` (match switcher, scoreboard, batting/bowling tables, recent balls, commentary feed, planned AI/WebSocket placeholders)
  - `LoginPage` & `SignupPage` (client-validated Day 1 UI forms)
- Isolated clearly labelled temporary static demo data in `client/src/data/demoMatches.js` with `DemoBanner` notices.

### 4. Backend (`server/`)
- Initialized CommonJS package (`"type": "commonjs"`, zero TypeScript).
- Installed `express` (`^5.3.0`), `cors` (`^2.8.6`), `dotenv` (`^18.0.10`), `helmet` (`^9.0.0`), `prisma` (`7.10.1`), `@prisma/client` (`7.10.1`), `@prisma/adapter-pg` (`7.10.1`), `pg` (`^8.23.1`), `ws` (`^8.23.4`), `bcryptjs` (`^3.0.3`), `jsonwebtoken` (`^9.0.3`), and `nodemon` (`^3.1.14`).
- Created modular `server/src/` layout (`config`, `controllers`, `middleware`, `routes`, `services`, `websocket`, `simulator`, `ai`, `utils`, `app.js`, `server.js`).
- Bootstrapped Express 5 via `http.createServer(app)` in `src/server.js` for future `ws` integration and implemented `GET /api/health` returning `{ "status": "ok" }`.

### 5. Database & Prisma Setup
- Configured `server/prisma.config.js` (CommonJS) and `server/prisma/schema.prisma` for PostgreSQL using `prisma-client-js`.
- Connected Prisma Client through `@prisma/adapter-pg` and `pg.Pool` in `server/src/config/prisma.js`, skipping the startup DB ping gracefully when `DATABASE_URL` is unset.
- Created `server/.env.example` with `DATABASE_URL`, `JWT_SECRET`, `GEMINI_API_KEY`, `PORT=5000`, and `CLIENT_URL` (no invented credentials).

### 6. Verification Results
- `client`: `npm run lint` (`oxlint`) passed with 0 warnings and 0 errors; `npm run build` produced `dist/` cleanly in 253 ms.
- `server`: `npx prisma validate` and `npx prisma generate` succeeded.
- PostgreSQL connectivity: Created local `krikbuzz_live` database and verified `SELECT 1` via Prisma ORM (`{"configured":true,"connected":true}`).
- Dev servers & `/api/health`: Confirmed port `5000` is currently held by macOS `ControlCenter` (AirTunes/AirPlay Receiver) and port `5173` by an existing local Node process; verified Krikbuzz Live backend (`PORT=5055` with DB and `PORT=5056` without `DATABASE_URL`) returned `HTTP 200 {"status":"ok"}` with expected CORS/Helmet headers, `404` handler returned `{"error":"Route not found: GET /api/missing"}`, and Vite dev server (`--port 5175`) served HTTP 200.


---

## Day 2 — Database Schema, Migrations, Authentication & Match APIs (2026-12-22)

### 1. Pre-Coding Inspection & Blocker Fix
- Verified PostgreSQL 18.4 running on port `5432`, database `krikbuzz_live`, and role `aditya` connected successfully via Prisma ORM (`Runtime Prisma check: {"configured":true,"connected":true}`).
- Resolved PostgreSQL 18 schema permission blocker on `krikbuzz_live` (`ERROR: permission denied for schema public`) by granting `USAGE, CREATE` on schema `public` to `aditya`.
- Hardened `dotenv` loading paths in `server/src/config/env.js` and `server/prisma.config.js`, added idle `pg.Pool` error logging in `server/src/config/prisma.js`, and added `EADDRINUSE` / double-start handling in `server/src/server.js`.

### 2. Database Schema, Migration & Seed
- Designed `server/prisma/schema.prisma` with enums (`UserRole`, `MatchStatus`, `InningsStatus`, `AICommentaryStatus`) and models:
  - `User`, `Match`, `MatchState`, `Innings`, `Ball`, `Prediction`, `ChatMessage`, `AICommentary`
  - Added unique constraints (`User.email`, `Innings(matchId, inningsNumber)`, `Ball(matchId, seq)`, `Prediction(userId, matchId, innings, over)`, `AICommentary.ballId`), foreign keys with `ON DELETE CASCADE`, and query indexes.
- Created and applied migration `20261222170111_init_core_schema`.
- Created idempotent `server/prisma/seed.js` (`npm run db:seed`) seeding match `demo`, initial `MatchState`, and initial `Innings` (with optional env-driven `ADMIN` seed and no hardcoded credentials).

### 3. Authentication, Authorization & Match APIs
- Added `AppError` (`server/src/utils/AppError.js`) and JWT utilities (`server/src/utils/jwt.js`).
- Implemented middleware: `authenticate`, `authorizeRole` (`server/src/middleware/auth.js`), `validateRequest` (`server/src/middleware/validateRequest.js`), and expanded `errorHandler` (`server/src/middleware/errorHandler.js`).
- Implemented auth endpoints: `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`, and `GET /api/auth/admin-check` (`server/src/services/authService.js`, `server/src/controllers/authController.js`, `server/src/routes/authRoutes.js`).
- Implemented PostgreSQL-backed match endpoints: `GET /api/matches`, `GET /api/matches/:id`, and `GET /api/matches/:id/balls?since=0` (`server/src/services/matchService.js`, `server/src/controllers/matchController.js`, `server/src/routes/matchRoutes.js`).

### 4. Documentation & Automated Testing
- Added `docs/DATABASE.md`, `docs/API.md`, and updated `README.md`.
- Added integration test suite `server/tests/day2.test.js` (`npm test`) covering 18 tests across 4 suites (Day 1 health, signup/login/hashing/validation/duplicate/role escalation, JWT & `FAN`/`ADMIN` authorization, and match/ball queries) — all 18 passing with 0 failures.

### 5. Day 2 Final Audit & Hardening
- Consolidated duplicate `requirePrisma()` helpers into `requirePrismaClient()` in `server/src/config/prisma.js`.
- Pinned JWT signing and verification to `HS256` in `server/src/utils/jwt.js` and handled `NotBeforeError` + `env.nodeEnv` consistently in `server/src/middleware/errorHandler.js`.
- Hardened `validateRequest.js`: enforced PostgreSQL 32-bit integer bounds (`<= 2147483647`) and non-array check on `?since`, bounded email length (`<= 254`), and rejected non-object JSON payloads with `400`.
- Added explicit `express.json({ limit: '100kb' })` payload limit in `server/src/app.js`.
- Expanded `server/tests/day2.test.js` with edge-case tests for nonexistent-email login (`401`), wrong-secret JWT (`401`), malformed/non-object JSON (`400`), `?since` INT4 overflow & duplicate-param rejection (`400`), and missing-match ball history (`404`).

---

## Day 3 — Cricket Engine, Simulator, WebSockets, Replay Recovery, Load Test, Live Frontend & Audit (2026-12-22 / 2026-12-23)

### 1. Transactional Cricket Scoring Engine (`server/src/services/scoringService.js`)
- Implemented cricket delivery normalization and pure scoreboard calculation helpers (`isLegalDelivery`, `calculateDeliveryTotal`, `calculateOvers`, `calculateRunRate`, `normalizeDelivery`, `updateScore`, `formatMatchState`).
- Enforced cricket laws across dot balls, `1–6` runs, `WIDE` (`batterRuns = 0`, `extras >= 1`, illegal), `NO_BALL` (`extras >= 1`, illegal, optional `batterRuns`), `BYE`/`LEG_BYE` (`batterRuns = 0`, `extras >= 1`, legal), and wickets (preserving delivery legality).
- Implemented `applyDeliveryInTransaction` / `recordDelivery` and `startNextInnings` using `prisma.$transaction` with PostgreSQL `FOR UPDATE` row locks on `Match` and `MatchState` to allocate monotonic `seq` numbers safely and persist `Ball` + `MatchState` atomically.
- Verified with `server/tests/scoring.test.js` (including `[1, 4, wide, 0, 6, wicket, 2]` -> `14/1`, `6` legal balls, `1.0` overs, rollback on failure, and concurrent write ordering).

### 2. Automatic & Admin-Controlled Match Simulator (`server/src/simulator/matchSimulator.js`)
- Built `MatchSimulatorManager` using recursive `setTimeout` scheduling (`running`, `inFlight`, `pendingStarts` concurrency guards) generating realistic cricket deliveries at configurable intervals (default `3000 ms` via `SIMULATOR_INTERVAL_MS`).
- Integrated startup auto-resume (`resumeDemoSimulator()` in `server/src/server.js`) and graceful shutdown (`stopAllSimulators()`), plus `INNINGS_BREAK` transitions, `COMPLETED` exhibition rollover on `demo`, and exponential backoff retry on transient DB failures.
- Exposed `POST /api/matches/:id/simulate` guarded by `authenticate`, `authorizeRole('ADMIN')`, and `validateSimulateBody`.
- Verified with `server/tests/simulator.test.js` (`3s` delivery cadence, restart continuity, DB error recovery, no duplicate loops, and RBAC `401`/`403`/`200`).

### 3. Native WebSocket Hub & Reliable Replay/Live Handoff (`server/src/websocket/wsHub.js`)
- Attached `WebSocketHub` directly to `http.createServer(app)` at `/ws?matchId=<id>&since=<seq>`.
- Added HTTP upgrade validation (`matchId`, 32-bit `since`, PostgreSQL match existence), HS256 JWT authentication via `Authorization: Bearer` or `krikbuzz-auth` subprotocol (without echoing tokens), connection limits, slow-client backpressure checks, `ping`/`pong` heartbeats (`30s` default), and `1001` close frames on server shutdown.
- Implemented zero-loss replay/live handoff (`replayAndHandoff`): immediate socket registration in buffering mode -> PostgreSQL `MAX(seq)` high-water mark -> paginated replay (`since < seq <= highWaterMark`) -> synchronous buffer flush (`seq > highWaterMark`) -> `lastSentSeq` deduplication.
- Verified with `server/tests/websocket.test.js` and `server/tests/replay.test.js` (including replay/live race-condition test, disconnect mid-replay, server restart recovery, and duplicate/out-of-order suppression).

### 4. 50-Client WebSocket Load Testing (`server/scripts/wsLoadTest.js`)
- Implemented real-backend load harness measuring commit-to-client delivery latency via `process.hrtime.bigint()`, connection rate, missing/duplicate/ordering counts, slow TCP consumer isolation, and `SIGTERM` shutdown behavior across 7 scenarios.
- Executed `LOAD_TEST_PORT=5059 npm run loadtest` (`100%` connection success across 10/25/50 clients and 50 simultaneous reconnects, `0` missing, `0` duplicates, `0` ordering errors; `p50` `0.805 ms`, `p99` `1.602 ms`, `max` `1.628 ms` at 50 steady clients; `50/50` clean `1001` shutdown in `111 ms`).

### 5. Live React Match Centre Integration (`client/`)
- Added `client/.env.example`, updated `client/src/services/api.js` (`VITE_WS_URL` / `VITE_API_URL` + `buildMatchWebSocketUrl`), and built `useMatchSocket` (`client/src/hooks/useMatchSocket.js`) + `scoreboardState` helpers (`client/src/utils/scoreboardState.js`).
- Connected `HomePage.jsx` (`GET /api/matches`) and `MatchCentrePage.jsx` (all 11 broadcast fields and 7 UI states) to PostgreSQL + live `/ws` stream, eliminating reliance on static demo fixtures.
- Verified `client` lint (`oxlint`: `0` errors/warnings), unit tests (`scoreboardState.test.js`: `3/3`), Vite production build (`dist/`), and live Chromium desktop (`1280x800`) + mobile (`375x812`) verification (`0` console errors, `0` failed requests, `0` duplicate `Seq #`, `0` horizontal overflow).

### 6. Day 3 Final Audit
- Audited `scoringService`, `matchSimulator`, `wsHub`, REST/auth middleware, `.gitignore`/`.env` hygiene, and `client` state synchronization.
- Fixed `server/tests/database.test.js` (`innings >= 1` and `=== currentInnings`) so seeded `demo` checks remain valid once live simulation advances `demo` into Innings 2.
- Documented verified findings and added [`docs/TESTING.md`](docs/TESTING.md), updating [`README.md`](README.md), [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/API.md`](docs/API.md), [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md), and `DEVELOPMENT_LOG.md`.

---

## Day 4 — Predictions, Moderated Fan Chat, AI Commentary, Ask the Match, Frontend Integration & Audit (2026-12-23)

### 1. Prediction Engine & Leaderboard (`server/src/services/predictionService.js`, `docs/PREDICTIONS.md`)
- Applied migration `20261222193123_add_prediction_scored_at` adding `Prediction.scoredAt` for idempotent scoring.
- Implemented `FAN`-only `POST /api/matches/:id/predictions`, `GET /api/matches/:id/predictions` (enriched with `actualRuns` / `actualBucket` for scored overs), and public `GET /api/matches/:id/leaderboard`.
- Aligned `FOR UPDATE` row-locking order (`Match` -> `MatchState`) with `scoringService.js` so predictions lock deterministically when the first delivery of the target over commits and score atomically (`10` exact, `3` adjacent, `0` miss, including extras) when the 6th legal delivery commits.
- Verified with `server/tests/prediction.test.js` (including concurrent duplicate/lock races, extras inclusion, rollback atomicity, and deterministic leaderboard tie-breaking).

### 2. Realtime Fan Chat & Rate Limiting (`server/src/services/chatService.js`, `server/src/utils/rateLimiter.js`)
- Implemented `POST /api/matches/:id/chat` (HTML/script sanitization, `<= 500` chars) and cursor-paginated chronological `GET /api/matches/:id/chat` without leaking private user fields.
- Implemented `InMemorySlidingWindowStore` (`5` messages per `10s` per user, bounded LRU eviction `maxKeys = 10000`, `429` + `Retry-After` / `X-RateLimit-*` headers) and post-commit-only WebSocket `chat` broadcasting per `matchId`.
- Verified with `server/tests/chat.test.js`.

### 3. Fail-Closed AI Chat Moderation (`server/src/ai/moderationService.js`)
- Integrated `@google/genai` (`gemini-2.5-flash`) with `Type.OBJECT` JSON schema (`ALLOW`/`BLOCK`, category, reason), untrusted JSON message isolation, `4000 ms` abort timeout, and strict backend schema validation.
- Enforced fail-closed behavior (`422` for blocked harassment/threats/hate; `503` without persisting or broadcasting on provider timeout/outage/malformed JSON/missing key).
- Verified with `server/tests/moderation.test.js` (deterministic mock tests) and `server/scripts/testModerationLive.js`.

### 4. Asynchronous AI Ball-by-Ball Commentary (`server/src/ai/commentaryService.js`, `server/src/ai/commentaryWorker.js`)
- Applied migration `20261222194419_add_commentary_job_fields` adding durable outbox columns (`attempts`, `maxAttempts`, `nextRunAt`, `lockedAt`, `lastError`, `updatedAt`) to `AICommentary`.
- Enqueued `PENDING` jobs transactionally inside `applyDeliveryInTransaction` (`ON CONFLICT ("ballId") DO NOTHING`) so `ball` persistence and live `ball` broadcasts never block on Gemini.
- Built `CommentaryWorkerManager` claiming jobs via PostgreSQL `FOR UPDATE OF c SKIP LOCKED`, with exponential backoff retries, stale `PROCESSING` recovery on restart, contradiction checks, and separate `commentary` / `commentary_status` WebSocket events.
- Verified with `server/tests/commentary.test.js`.

### 5. Retrieval-Grounded Ask the Match Assistant (`server/src/ai/askMatchService.js`, `docs/ASK_MATCH.md`)
- Applied migration `20261222194808_add_ball_player_names` adding nullable `batterName`, `bowlerName`, and composite index `Ball_matchId_innings_batterName_idx`; updated `scoringService.js` and `matchSimulator.js` to record player identities.
- Implemented `POST /api/matches/:id/ask` (`<= 300` chars, `10/min` rate limit, deterministic intent classifier, whitelisted parameterized Prisma/`$queryRaw` queries, contradiction/entity guard `validateAnswerAgainstFacts`, honest `EMPTY_MATCH`/`MISSING_DATA`/`UNSUPPORTED` refusals, and deterministic PostgreSQL fallback on timeout/error/contradiction/missing key).
- Verified with `server/tests/askMatch.test.js` covering all 13 scenarios.

### 6. Day 4 Frontend Integration & Final Audit (`client/`)
- Extended `useMatchSocket` and `scoreboardState.js` to multiplex `ball`, `commentary`, `commentary_status`, `chat`, and `prediction_update` frames over the single shared `/ws` connection.
- Added `FanChatPanel.jsx` and `AskMatchPanel.jsx`, upgraded `PredictionPanel.jsx` (current innings, lock status, disabled locked controls, results & points), `LeaderboardCard.jsx`, and `MatchCentrePage.jsx` (non-blocking AI commentary statuses + responsive layout), and removed stale Day 1 planned/upcoming placeholders.
- Fixed duplicate `Enter` form submissions discovered during browser testing in `FanChatPanel.jsx`, `AskMatchPanel.jsx`, and `PredictionPanel.jsx`, and eliminated `oxlint` `react(set-state-in-effect)` warnings in `MatchCentrePage.jsx`.
- Final verification: `client` lint `0` warnings/errors (`21` files), `scoreboardState.test.js` `5/5`, `vite build` clean, `server` `npm test` `92/92` (`26` suites), Prisma `4` migrations up to date, and Chromium E2E across `1440x900`, `768x1024`, and `390x844`.
