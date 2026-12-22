# Krikbuzz Live — System Architecture (Day 3)

## 1. Architectural Overview

Krikbuzz Live separates the React SPA frontend (`client/`) from a modular CommonJS backend (`server/`) that runs HTTP REST endpoints, an automatic match simulator, and a native `ws` WebSocket hub on a single shared Node `http.Server` backed by PostgreSQL + Prisma ORM.

```text
+------------------------------------------+
|             Frontend (client/)           |
|  React 19 + Vite 8 + Tailwind CSS v4     |
|  Axios REST client + useMatchSocket()    |
+--------------------+---------------------+
                     |
     HTTP REST       |       WebSocket (/ws?matchId=...&since=...)
     (/api/*)        |       Subprotocol: krikbuzz-auth, <jwt>
                     v
+------------------------------------------+
|     Backend HTTP Server (server.js)      |
|         http.createServer(app)           |
|  +-----------------+------------------+  |
|  |  Express 5 App  |   WebSocketHub   |  |
|  |  (src/app.js)   |  (src/websocket) |  |
|  +--------+--------+---------+--------+  |
|           |                  ^           |
|           v                  | post-commit broadcast
|  +--------+------------------+--------+  |
|  |  Services & Domain Logic           |  |
|  |  authService / matchService /      |  |
|  |  scoringService (FOR UPDATE tx)    |  |
|  +--------+------------------+--------+  |
|           ^                              |
|           | recursive setTimeout (3s)    |
|  +--------+---------------------------+  |
|  |  MatchSimulatorManager (simulator) |  |
|  +--------+---------------------------+  |
+-----------|------------------------------+
            | pg.Pool + @prisma/adapter-pg
            v
+------------------------------------------+
|        PostgreSQL 18.4 (krikbuzz_live)   |
|  Match, MatchState, Innings, Ball, User  |
|  (+ Day 4: Prediction, Chat, AIComment)  |
+------------------------------------------+
```

---

## 2. Backend Architecture (`server/`)

The backend uses pure **CommonJS** (`"type": "commonjs"`):

- **HTTP + WS Server Bootstrap ([`src/server.js`](../server/src/server.js)):**
  - Creates a single `http.createServer(app)` instance and binds [`WebSocketHub`](../server/src/websocket/wsHub.js) via `attachWebSocketHub(server)` so REST and `/ws` share the exact same host and port.
  - Verifies PostgreSQL connectivity on startup (`checkDatabaseConnection()`), auto-resumes simulation on match `demo` when `SIMULATOR_ENABLED !== 'false'`, handles `EADDRINUSE` / `EACCES` diagnostics, and coordinates graceful shutdown on `SIGINT`/`SIGTERM` (`stopAllSimulators()` -> `closeWebSocketHub()` -> `server.close()` -> `disconnectDatabase()`).

- **Express 5 Pipeline ([`src/app.js`](../server/src/app.js)):**
  - Enforces `helmet()`, `cors` restricted to `env.clientUrls` (`CLIENT_URL`), `express.json({ limit: '100kb' })`, `/api` health routes, `/api/auth` auth/RBAC routes, `/api/matches` match/ball/simulator control routes, and centralized `notFoundHandler` + `errorHandler`.

- **Authentication & RBAC ([`src/services/authService.js`](../server/src/services/authService.js), [`src/middleware/auth.js`](../server/src/middleware/auth.js)):**
  - Passwords hashed with `bcryptjs` (`cost = 10`); tokens signed and verified strictly using `HS256` JWTs.
  - Public signup forces `role: 'FAN'` and returns `403` on elevated role requests.
  - `authenticate` validates Bearer tokens and verifies the user record in PostgreSQL; `authorizeRole` enforces `FAN` vs `ADMIN` permissions.

- **Transactional Cricket Scoring Engine ([`src/services/scoringService.js`](../server/src/services/scoringService.js)):**
  - Normalizes deliveries across dot balls, batter runs (`1–6`), `WIDE`, `NO_BALL`, `BYE`, `LEG_BYE`, and `wicket` / `wicketType`.
  - Enforces cricket laws: `WIDE` and `NO_BALL` require `extras >= 1` and are illegal deliveries (`legal = false`); `BYE` and `LEG_BYE` are legal deliveries with `batterRuns = 0`; wickets do not mark a delivery illegal; only legal balls advance `overNumber`/`delivery`; 6 legal balls complete one over; `runRate = Number(((totalRuns * 6) / legalBalls).toFixed(2))`.
  - `applyDeliveryInTransaction` executes inside `prisma.$transaction` with PostgreSQL row locks (`SELECT ... FROM "Match" FOR UPDATE` and `SELECT ... FROM "MatchState" FOR UPDATE`), allocates monotonic `seq = COALESCE(MAX(seq), 0) + 1`, inserts `Ball`, updates `MatchState`, and manages `INNINGS_BREAK` / `COMPLETED` state transitions atomically.

- **Automatic Cricket Simulator ([`src/simulator/matchSimulator.js`](../server/src/simulator/matchSimulator.js)):**
  - `MatchSimulatorManager` uses recursive `setTimeout` scheduling guarded by `running`, `inFlight`, and `pendingStarts` maps so neither concurrent HTTP `POST /api/matches/:id/simulate` requests nor overlapping async DB calls can spawn duplicate loops.
  - Commits each generated delivery via `recordDelivery(...)` **before** calling `wsHub.broadcastBall(result.ball)`, guarantees PostgreSQL remains the single source of truth, handles `INNINGS_BREAK` (`startNextInnings`), auto-restarts completed `demo` cycles (`resetCompletedDemoMatch`), and backs off exponentially up to `30s` on transient DB failures.

- **Real-Time WebSocket Hub & Replay/Live Handoff ([`src/websocket/wsHub.js`](../server/src/websocket/wsHub.js)):**
  - Authenticates HTTP `upgrade` requests on `/ws?matchId=...&since=...` using Bearer headers or the browser subprotocol `krikbuzz-auth, <jwt>` (negotiating `'krikbuzz-auth'` without echoing the token back).
  - Enforces capacity caps (`WS_MAX_CONNECTIONS`, `WS_MAX_CONNECTIONS_PER_MATCH`), slow-consumer buffer thresholds (`WS_MAX_BUFFERED_BYTES`), and periodic `ping`/`pong` heartbeats (`WS_HEARTBEAT_INTERVAL_MS`).
  - **Zero-Loss Replay Handoff:** New sockets are registered immediately in buffering mode (`isReplaying = true`), PostgreSQL `MAX(seq)` is captured as `highWaterMark`, missed persisted balls (`since < seq <= highWaterMark`) are paginated ascending in `WS_REPLAY_BATCH_SIZE` chunks, buffered live deliveries with `seq > highWaterMark` are sorted and flushed synchronously, and per-socket `lastSentSeq` suppresses duplicates.

---

## 3. Frontend Architecture (`client/`)

- **Routing & Theme ([`src/App.jsx`](../client/src/App.jsx)):** Uses React Router v7 (`/` Hero + Live Matches, `/matches` & `/matches/:matchId` Match Centre, `/login`, `/signup`) styled with Tailwind CSS v4 (dark navy `#060d1f`, white typography, emerald live indicators, amber/gold highlights).
- **API & Auth Layer ([`src/services/api.js`](../client/src/services/api.js)):** Axios instance targeting `VITE_API_URL` (default `http://localhost:5000/api`) with Bearer request interceptor, `localStorage` auth events (`AUTH_CHANGED_EVENT`), and `buildMatchWebSocketUrl` targeting `VITE_WS_URL` or derived `ws:`/`wss:` origin.
- **Realtime Recovery Hook ([`src/hooks/useMatchSocket.js`](../client/src/hooks/useMatchSocket.js)) & Scoreboard Projection ([`src/utils/scoreboardState.js`](../client/src/utils/scoreboardState.js)):**
  - Hydrates authoritative state via `GET /api/matches/:id` and `GET /api/matches/:id/balls?since=0`.
  - Updates `liveStateRef` and `lastSeqRef` synchronously as WebSocket `ball` events arrive to avoid batched-state race conditions.
  - Ignores duplicate frames (`seq <= lastSeq`), triggers immediate reconnect replay when a sequence gap is detected (`seq > lastSeq + 1`), resyncs from REST on innings transitions or `demo` rollover (`seq === 1` after `lastSeq > 1`), debounces reconnect loops with exponential backoff (`1s` to `10s`), and cleans up timers/sockets on unmount.
- **Reserved / Upcoming Directories:** `server/src/ai/` remains reserved for Day 4 Gemini commentary generation; legacy Day 1 static fixture `client/src/data/demoMatches.js` is unused by active routes.
