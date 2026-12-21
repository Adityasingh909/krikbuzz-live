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
