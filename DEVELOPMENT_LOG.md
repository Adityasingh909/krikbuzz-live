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
