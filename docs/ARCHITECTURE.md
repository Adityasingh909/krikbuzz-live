# Krikbuzz Live — Initial Architecture (Day 1)

## 1. Architectural Overview

Krikbuzz Live is structured as a decoupled monorepo separating the single-page client (`client/`) from the CommonJS API and real-time server (`server/`):

```text
+-----------------------------------+        HTTP REST (/api/*)        +-------------------------------------+
|        Frontend (client/)         | <------------------------------> |           Backend (server/)         |
|  React 19 + Vite + Tailwind v4    |                                  |  Node.js + Express 5 (CommonJS)     |
|  React Router + Axios             |   Planned WebSocket (ws) Stream  |  http.createServer(app)             |
|                                   | <==============================> |  PostgreSQL via Prisma ORM + pg     |
+-----------------------------------+                                  +-------------------------------------+
```

## 2. Frontend Architecture (`client/`)

- **Entry & Routing (`src/App.jsx`):** Uses `react-router-dom` (`BrowserRouter`) inside a shared `Layout` shell with a persistent `Navbar`.
- **Pages:**
  - `/` (`HomePage`): Broadcast hero, featured demo match card, multi-format ticker cards, and roadmap pillars.
  - `/matches` and `/matches/:matchId` (`MatchCentrePage`): Switchable scoreboard, batting/bowling tables, over-by-over pill timeline, commentary stream, and Day 1 AI/WebSocket preview panels.
  - `/login` (`LoginPage`) and `/signup` (`SignupPage`): Responsive authentication forms ready for upcoming JWT endpoints.
- **API Client (`src/services/api.js`):** Centralized Axios instance targeting `VITE_API_URL` (default `http://localhost:5000/api`) with `checkBackendHealth()` used by the Navbar status indicator.
- **Demo Isolation (`src/data/demoMatches.js` & `DemoBanner`):** Temporary static match payloads are isolated in one module and explicitly labelled in the UI so they can be cleanly swapped for live backend data later.

## 3. Backend Architecture (`server/`)

The backend uses pure **CommonJS** (`"type": "commonjs"`) with zero TypeScript:

- **Express App (`src/app.js`):** Configures `helmet` security headers, `cors` locked to `CLIENT_URL`, JSON body parsing (`express.json()`), `/api` routes, and centralized 404/error handlers.
- **HTTP Bootstrap (`src/server.js`):** Explicitly wraps the Express app in `http.createServer(app)` instead of calling `app.listen()`. This allows a native `ws` WebSocketServer to attach directly to the same HTTP server instance and port during upcoming real-time milestones.
- **Modular Directory Layout (`src/`):**
  - `config/` — Environment loading (`env.js`) and Prisma client lifecycle (`prisma.js`).
  - `routes/` & `controllers/` — Thin route definitions delegating to request handlers (`healthRoutes.js` -> `healthController.js`).
  - `middleware/` — Shared 404 and Express 5 error middleware (`errorHandler.js`).
  - `services/`, `websocket/`, `simulator/`, `ai/`, `utils/` — Reserved clean module boundaries for upcoming days.

## 4. Database Architecture (PostgreSQL + Prisma)

- **Prisma Configuration (`prisma.config.js` & `prisma/schema.prisma`):** Configured for PostgreSQL using a CommonJS `prisma.config.js` and `prisma-client-js` generator.
- **Runtime Connection (`src/config/prisma.js`):** Combines `pg.Pool` with `@prisma/adapter-pg` (`PrismaPg`) inside a lazy singleton (`getPrismaClient()`).
  - If `DATABASE_URL` is not configured yet, startup skips the DB ping so `/api/health` remains testable immediately after cloning.
  - When `DATABASE_URL` is provided, `checkDatabaseConnection()` verifies connectivity with `SELECT 1` via `prisma.$queryRaw`, and `disconnectDatabase()` closes both Prisma and `pg.Pool` on `SIGINT`/`SIGTERM`.
