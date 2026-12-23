# Krikbuzz Live — Day 5 Complete Project Audit

**Audit Date:** 2026-12-23  
**Scope:** Full-stack inspection of `client/`, `server/`, Prisma schema & migrations, REST/WebSocket APIs, security controls, automated test execution, and Day 1–4 documentation.

---

## 1. Current Project Architecture

- **Monorepo Layout:**
  - `client/` — React 19 + Vite 8 + Tailwind CSS v4 + React Router v7 + Axios SPA (`HomePage`, `MatchCentrePage`, `LoginPage`, `SignupPage`).
  - `server/` — Node.js `v26.12.0` + Express 5 (CommonJS) + `http.createServer(app)` sharing one HTTP server with native `ws` (`WebSocketHub`).
  - `docs/` — `ARCHITECTURE.md`, `DATABASE.md`, `API.md`, `PREDICTIONS.md`, `ASK_MATCH.md`, `TESTING.md`, `PERFORMANCE.md`, and `DAY5_AUDIT.md`.
- **Persistence & Realtime Data Flow:**
  - PostgreSQL `18.4` via Prisma `7.10.1` (`@prisma/adapter-pg` + `pg.Pool`) in [`server/src/config/prisma.js`](../server/src/config/prisma.js).
  - [`scoringService.js`](../server/src/services/scoringService.js) serializes `Ball`, `MatchState`, `AICommentary` outbox enqueueing, and completed-over `Prediction` scoring inside single `FOR UPDATE`-locked transactions.
  - [`MatchSimulatorManager`](../server/src/simulator/matchSimulator.js) runs recursive `setTimeout` delivery ticks and broadcasts committed balls via [`wsHub.js`](../server/src/websocket/wsHub.js).
  - [`CommentaryWorkerManager`](../server/src/ai/commentaryWorker.js) polls/wakes asynchronously using `FOR UPDATE OF c SKIP LOCKED`, calls Gemini, and emits separate `commentary` / `commentary_status` WebSocket events.
  - Frontend [`useMatchSocket.js`](../client/src/hooks/useMatchSocket.js) maintains a single `/ws?matchId=<id>&since=<lastSeq>` connection per active match, multiplexing `ball`, `commentary`, `commentary_status`, `chat`, and `prediction_update` frames.

---

## 2. Feature Classification & Working Features

| Area | Status | Evidence / Verification Notes |
|---|---|---|
| Health & Auth (`GET /api/health`, `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me`, `GET /api/auth/admin-check`) | **PASS** | Verified in `server/tests/day2.test.js` (`19/19` tests: bcryptjs hashing, no `passwordHash` leaks, `HS256` JWT validation, role escalation `403`, `FAN`/`ADMIN` RBAC). |
| Match & Ball APIs (`GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=0`) | **PASS** | Verified in `day2.test.js` + `matchService.js` (strict `seq > since`, ascending order, empty array `[]`, INT4 bounds, `aiCommentary` hydration). |
| Cricket Scoring Engine (`scoringService.js`) | **PASS** | Verified in `server/tests/scoring.test.js` (`15/15` tests: dot/1-6/wide/no-ball/bye/leg-bye/wicket, legal ball rules, run rate = `totalRuns / (legalBalls / 6)`, rollback, concurrent `seq`, innings transition). |
| Match Simulator & Admin Control (`POST /api/matches/:id/simulate`) | **PASS** | Verified in `server/tests/simulator.test.js` (`7/7` tests: single-loop idempotency, `<= 3s` tick cadence, restart continuity, `ADMIN`-only `401`/`403`/`200`). |
| Native WebSocket & Replay Handoff (`/ws?matchId=...&since=...`) | **PASS** | Verified in `websocket.test.js` (`7/7`), `replay.test.js` (`7/7`), and 50-client `wsLoadTest.js` (`100%` connected, `0` missing/duplicate/out-of-order, `p99 <= 4.281 ms`). |
| Predictions & Leaderboard (`POST/GET /api/matches/:id/predictions`, `GET /api/matches/:id/leaderboard`) | **PASS** | Verified in `server/tests/prediction.test.js` (`6/6` tests: `FAN`-only, 1 per user per over, `P2002` + `FOR UPDATE` lock at over start, `10`/`3`/`0` scoring with extras, `scoredAt` idempotency, deterministic leaderboard). |
| Realtime Fan Chat & Rate Limit (`POST/GET /api/matches/:id/chat`) | **PASS** | Verified in `server/tests/chat.test.js` (`7/7` tests: JWT auth, HTML/script strip, `<= 500` chars, `5 msgs / 10s` sliding window -> `429`, post-commit WS broadcast per `matchId`, chronological cursor pagination). |
| AI Chat Moderation (`moderationService.js`) | **PARTIAL** | **PASS** in automated mocked tests (`server/tests/moderation.test.js` `6/6`: `422` block, `ALLOW` `201`, prompt injection isolation, `503` fail-closed on timeout/malformed/outage). **PARTIAL** for live Gemini API calls because `GEMINI_API_KEY` is currently empty in local `server/.env` (live requests fail closed with `503`). |
| AI Ball Commentary (`commentaryService.js`, `commentaryWorker.js`) | **PARTIAL** | **PASS** for durable outbox creation, non-blocking `ball` WS broadcast, retries, restart recovery, and duplicate prevention (`server/tests/commentary.test.js` `6/6`). **PARTIAL** for live Gemini phrasing while `GEMINI_API_KEY` is unset (jobs exhaust `3` attempts and transition to `FAILED`). |
| Ask the Match (`POST /api/matches/:id/ask`, `askMatchService.js`) | **PARTIAL** | **PASS** for DB retrieval queries (top scorer, runs, wickets, run rate, fours/sixes, previous over), `EMPTY_MATCH`/`MISSING_DATA`/`UNSUPPORTED` refusals, SQL/prompt-injection blocking, `10/min` rate limit, and deterministic fallback (`server/tests/askMatch.test.js` `5/5`). **PARTIAL** for live Gemini phrasing while `GEMINI_API_KEY` is unset. |
| Frontend Integration (`client/`) | **PASS** | Verified `oxlint` (`0` warnings, `0` errors across `21` files), `scoreboardState.test.js` (`5/5`), Vite production build (`286 ms`), and Day 4 Chromium E2E across `1440×900`, `768×1024`, and `390×844` (with mocked chat/commentary adapter for empty `GEMINI_API_KEY`). |

---

## 3. Broken or Incomplete Features

- **No broken (`FAIL`) features** were found in core application logic or automated suites.
- **Incomplete Live AI Runtime Configuration:** Live Gemini moderation, live Gemini ball commentary phrasing, and live Gemini Ask-the-Match phrasing are currently inactive in the local environment solely because `GEMINI_API_KEY` in `server/.env` is empty.

---

## 4. Automated Test Execution & Actual Results

All suites ran cleanly without weakening or skipping any assertions:

1. **Frontend Lint (`cd client && npm run lint`):**
   - `Found 0 warnings and 0 errors.` (`21` files, `104` rules, `76 ms`).
2. **Frontend Unit Tests (`cd client && node --test src/utils/scoreboardState.test.js`):**
   - `tests 5`, `pass 5`, `fail 0` (`126.27 ms`).
3. **Frontend Production Build (`cd client && npm run build`):**
   - `✓ 2310 modules transformed`, `✓ built in 285ms`.
4. **Backend Full Suite (`cd server && npm test`):**
   - `tests 92`, `suites 26`, `pass 92`, `fail 0`, `cancelled 0`, `skipped 0` (`7295.94 ms`).
   - Covers `database.test.js`, `day2.test.js`, `scoring.test.js`, `simulator.test.js`, `websocket.test.js`, `replay.test.js`, `prediction.test.js`, `chat.test.js`, `moderation.test.js`, `commentary.test.js`, and `askMatch.test.js`.
5. **Failed Tests:** `0` failures.

---

## 5. Security Risks & Audit Findings

- **Verified Strong Controls:**
  - `git ls-files "*.env" "server/.env*" "client/.env*"` lists only `.env.example` templates; `.env` is ignored by `.gitignore`.
  - `HS256` JWT algorithm pinned on sign and verify; `passwordHash` excluded across auth, leaderboard, and chat payloads.
  - `helmet()`, explicit CORS origin whitelist (`CLIENT_URL`), `100kb` JSON body limit, parameterized Prisma/`$queryRaw` queries, fail-closed AI moderation (`503`), and `validateAnswerAgainstFacts` numeric/entity guard on Ask-the-Match.
- **Identified Security Risks:**
  1. **Missing Auth Rate Limiting (Medium):** `POST /api/auth/login` and `POST /api/auth/signup` do not currently apply rate limiting, leaving them exposed to credential-stuffing or bcrypt CPU-exhaustion bursts (`bcryptjs` cost `10`).
  2. **Single-Instance Rate-Limit Store (Medium):** `InMemorySlidingWindowStore` is scoped to one Node process; multi-instance horizontal scaling would allow per-instance rate-limit multiplication.
  3. **Production Error Stack Hygiene (Good, verify `NODE_ENV=production`):** `errorHandler.js` suppresses `5xx` messages only when `NODE_ENV === 'production'`.

---

## 6. Database & Migration Status

- **Prisma Validation (`npx prisma validate`):** Valid (`Prisma schema loaded from prisma/schema.prisma`).
- **Migration Status (`npx prisma migrate status`):** `4 migrations found in prisma/migrations`, **`Database schema is up to date!`**:
  1. `20261222170111_init_core_schema`
  2. `20261222193123_add_prediction_scored_at`
  3. `20261222194419_add_commentary_job_fields`
  4. `20261222194808_add_ball_player_names`
- **Schema Integrity:** All required models (`User`, `Match`, `MatchState`, `Innings`, `Ball`, `Prediction`, `ChatMessage`, `AICommentary`), foreign keys (`ON DELETE CASCADE`), unique constraints, and query indexes are in place.

---

## 7. Frontend Integration Issues

- **Live Ball WS Frame Missing Player Names (Low):** `wsHub.js` `formatBallBroadcast` sends the compact 11-field Day 3 payload (omitting `batterName` and `bowlerName`), so newly arrived live WebSocket balls omit the `Bowler to Batter` subtitle until a REST sync (`Sync` / reload) hydrates full DB rows.
- **Unused Legacy Day 1 Files (Low):** `client/src/data/demoMatches.js` and `client/src/components/DemoBanner.jsx` remain in `client/src/` though no active routes import them.
- **Default Port 5000 Collision on macOS (Operational):** `ControlCenter` (AirPlay Receiver) listens on port `5000`, so local runs require `PORT=5001` in `server/.env` plus matching `CLIENT_URL` and `VITE_API_URL`.

---

## 8. Performance & Reliability Concerns

- **50-Client WebSocket Benchmark (`docs/PERFORMANCE.md`):** Loopback `p50 = 0.805 ms`, `p99 = 1.602 ms`, `max = 1.628 ms` (`0` missing/duplicate/out-of-order); slow TCP-paused consumers isolated cleanly without delaying healthy clients.
- **Minor Scaling Bottleneck:** `wsHub.sendBallToClient` runs `JSON.stringify(formatBallBroadcast(ball))` per client; pre-serializing once per committed ball would reduce CPU overhead at `1,000+` concurrent connections.
- **Commentary Outbox Without `GEMINI_API_KEY`:** With `GEMINI_API_KEY` empty, every simulated ball triggers `3` failed attempts (`FAILED`) in `AICommentary` unless `COMMENTARY_WORKER_ENABLED=false` or a valid key is supplied.

---

## 9. Prioritized Fixes

1. **P1 — Configure Valid `GEMINI_API_KEY` & Run Live Smoke Scripts:** Set `GEMINI_API_KEY` in `server/.env` and execute `node scripts/testModerationLive.js` and `node scripts/testCommentaryLive.js` to verify live Gemini moderation, commentary, and Ask-the-Match phrasing end-to-end.
2. **P2 — Add Rate Limiting to Auth Endpoints (`/api/auth/login`, `/api/auth/signup`):** Reuse `createRateLimitMiddleware` (keyed by `req.ip` / email) to protect bcrypt hashing and login attempts.
3. **P2 — Production Deployment Readiness (Day 5 Next):** Configure `NODE_ENV=production`, `CLIENT_URL`, non-5000 default port docs if needed, health/readiness DB check option, and Redis-backed rate limiting if scaling beyond 1 instance.
4. **P3 — Optional Polish:** Include `batterName` and `bowlerName` in `formatBallBroadcast` (or keep documented Day 3 contract), pre-serialize `ball` JSON once per broadcast in `wsHub.js`, and remove unused Day 1 `demoMatches.js` / `DemoBanner.jsx` if no longer needed for history.
