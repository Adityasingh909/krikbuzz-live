# Krikbuzz Live — Deployment Guide (Day 5)

This guide covers deploying **Krikbuzz Live** cleanly across a managed PostgreSQL database, a WebSocket-compatible Node.js backend host, and a static SPA frontend host.

---

## 1. Architecture Overview for Production

- **Frontend (`client/`):** Static Vite build (`client/dist/`) deployed on Vercel, Netlify, or Cloudflare Pages.
- **Backend (`server/`):** Long-running Node.js `v20+` process (`npm start` -> `node src/server.js`) deployed on Render, Railway, Fly.io, or a VM supporting persistent HTTP + `wss://` WebSocket connections. *(Serverless functions without persistent sockets are not compatible with `ws`.)*
- **Database:** Managed PostgreSQL `16+` (Neon, Supabase, RDS, Railway Postgres, or Render Postgres).
- **Horizontal Scaling Note:** Run **1 backend instance** for single-node simulator/WebSocket/in-memory rate-limit operation. To scale to `2+` backend instances, configure `REDIS_URL` with a Redis rate-limit adapter + Redis pub/sub for WebSocket fanout, and run `SIMULATOR_ENABLED=true` on only one dedicated worker/leader instance.

---

## 2. Database Setup & Prisma Migrations

1. Provision a PostgreSQL database and copy its TLS-enabled connection string.
2. Apply existing schema migrations without creating new dev migrations:

```bash
cd server
DATABASE_URL="<managed-postgres-url>" npx prisma migrate deploy
DATABASE_URL="<managed-postgres-url>" npm run db:seed
```

*(Never run `prisma migrate dev` or `prisma migrate reset` against a production database.)*

---

## 3. Backend Environment Variables (`server/`)

Configure these in your backend host's secret manager (never commit `.env`):

| Variable | Required | Example / Notes |
|---|---|---|
| `NODE_ENV` | Yes | `production` |
| `PORT` | Host-set | Usually injected by host (e.g. `10000` or `8080`) |
| `DATABASE_URL` | Yes | `postgresql://<user>:<password>@<host>:5432/<db>?sslmode=require` |
| `JWT_SECRET` | Yes | Random secret `>= 32` characters (`openssl rand -hex 32`) |
| `CLIENT_URL` | Yes | Exact frontend origin(s), e.g. `https://krikbuzz-live.vercel.app` (comma-separated if multiple) |
| `GEMINI_API_KEY` | Recommended | Google Gemini API key (server-side only; chat moderation fails closed `503` if unset) |
| `TRUST_PROXY` | Optional | Automatically enabled in `NODE_ENV=production`; set `true` behind proxies in staging |
| `SIMULATOR_ENABLED` | Optional | `true` on single instance (`false` on extra replicas) |
| `SIMULATOR_INTERVAL_MS` | Optional | `3000` |
| `COMMENTARY_WORKER_ENABLED` | Optional | `true` |
| `AUTH_LOGIN_RATE_LIMIT_MAX` | Optional | `10` (per `AUTH_LOGIN_RATE_LIMIT_WINDOW_MS`, default `900000`) |
| `AUTH_SIGNUP_RATE_LIMIT_MAX` | Optional | `10` (per `AUTH_SIGNUP_RATE_LIMIT_WINDOW_MS`, default `900000`) |
| `CHAT_RATE_LIMIT_MAX` | Optional | `5` (per `10000` ms) |
| `ASK_RATE_LIMIT_MAX` | Optional | `10` (per `60000` ms) |
| `REDIS_URL` | Scaling only | Required if running multiple backend instances |

**Backend Build & Start Commands:**
```bash
cd server
npm ci
npx prisma generate
npx prisma migrate deploy
npm start
```

**Health & Readiness Checks:**
- Liveness: `GET /api/health` -> `200 {"status":"ok"}`
- Readiness: `GET /api/health/ready` -> `200 {"status":"ok","database":"connected"}`

---

## 4. Frontend Build & Hosting (`client/`)

Set build-time environment variables in your frontend host:

| Variable | Required | Example |
|---|---|---|
| `VITE_API_URL` | Yes (if separate domain) | `https://api.krikbuzz.example.com/api` |
| `VITE_WS_URL` | Optional | Leave blank to derive `wss://api.krikbuzz.example.com/ws` automatically from `VITE_API_URL` |

**Frontend Build Command:**
```bash
cd client
npm ci
npm run build
# Output directory: client/dist
```

If hosting on an SPA platform (Vercel/Netlify), configure a rewrite so client-side routes (`/matches/demo`, `/login`, `/signup`) serve `index.html`.
