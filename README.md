# Krikbuzz Live

A real-time cricket broadcast and match intelligence web application built for **India AI Open Round 2**.

> **Status:** Day 2 — PostgreSQL schema & migrations, demo match seed script, JWT + bcryptjs authentication (`signup`, `login`, `me`), RBAC authorization (`FAN`, `ADMIN`), and PostgreSQL match/ball REST APIs.

---

## Tech Stack

- **Frontend:** React 19, Vite, JavaScript, Tailwind CSS v4 (`@tailwindcss/vite`), React Router, Axios, Lucide React
- **Backend:** Node.js, Express 5 (CommonJS), `http.createServer(app)`, Helmet, CORS, dotenv, `ws` (planned WebSocket server)
- **Database:** PostgreSQL, Prisma ORM (`prisma` + `@prisma/client` + `@prisma/adapter-pg`), `pg`
- **Upcoming:** Native WebSocket match simulator, JWT authentication (`bcryptjs` + `jsonwebtoken`), Gemini AI match insights

---

## Repository Structure

```text
krikbuzz-live/
├── client/                  # React + Vite + Tailwind CSS frontend
├── server/                  # Node.js + Express 5 (CommonJS) + Prisma backend
│   ├── prisma/
│   │   └── schema.prisma    # PostgreSQL Prisma schema
│   ├── prisma.config.js     # CommonJS Prisma CLI configuration
│   ├── .env.example         # Environment variable template
│   └── src/
│       ├── config/          # Environment & Prisma client setup
│       ├── controllers/     # Route request handlers
│       ├── middleware/      # Express error & 404 middleware
│       ├── routes/          # API route definitions
│       ├── services/        # Business logic (upcoming)
│       ├── websocket/       # Native ws handlers (upcoming)
│       ├── simulator/       # Live match simulator (upcoming)
│       ├── ai/              # Gemini API integration (upcoming)
│       ├── utils/           # Shared backend helpers (upcoming)
│       ├── app.js           # Express application setup
│       └── server.js        # HTTP server bootstrap & graceful shutdown
├── docs/
│   ├── ARCHITECTURE.md      # System architecture documentation
│   ├── DATABASE.md          # PostgreSQL schema, migrations, and seeding
│   └── API.md               # REST API endpoints, auth, and responses
├── DEVELOPMENT_LOG.md       # Day-by-day engineering log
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

### 1. Clone and install dependencies

```bash
# Install frontend dependencies
cd client
npm install

# Install backend dependencies
cd ../server
npm install
```

### 2. Configure backend environment variables

Copy `server/.env.example` to `server/.env` and fill in your local PostgreSQL connection string and secrets:

```bash
cd server
cp .env.example .env
```

Required variables in `server/.env`:

- `DATABASE_URL` — PostgreSQL connection string (e.g., `postgresql://<user>@localhost:5432/krikbuzz_live`)
- `JWT_SECRET` — Secret key for signing JWT auth tokens
- `GEMINI_API_KEY` — Google Gemini API key (for upcoming AI features)
- `PORT` — Backend HTTP port (defaults to `5000`)
- `CLIENT_URL` — Allowed frontend origin for CORS (defaults to `http://localhost:5173`)

### 3. Apply Prisma Migrations, Generate Client & Seed Database

```bash
cd server
npx prisma migrate dev
npx prisma generate
npm run db:seed
```

### 4. Run Automated Backend Tests

```bash
cd server
npm test
```

See [docs/DATABASE.md](docs/DATABASE.md) and [docs/API.md](docs/API.md) for schema and endpoint details.

---

## Running the Project

### Start the Backend (Port 5000)

```bash
cd server
npm run dev
```

> **macOS Note:** On macOS, **AirPlay Receiver** (`ControlCenter`) often listens on port `5000` by default. If you see `EADDRINUSE` on `:5000` or `403 AirTunes`, either disable AirPlay Receiver in macOS System Settings or set `PORT=5001` in `server/.env` (and `VITE_API_URL=http://localhost:5001/api` in `client/.env`).

Verify the health endpoint:

```bash
curl http://localhost:5000/api/health
# Expected: {"status":"ok"}
```

### Start the Frontend (Port 5173)

```bash
cd client
npm run dev
```

Open `http://localhost:5173` in your browser.

### Production Build (Frontend)

```bash
cd client
npm run build
```
