# Krikbuzz Live — API & WebSocket Reference (Day 4)

**HTTP Base URL:** `http://localhost:<PORT>/api` (default `PORT=5000`; use `5001` on macOS if AirPlay Receiver occupies `5000`)  
**WebSocket URL:** `ws://localhost:<PORT>/ws?matchId=<id>&since=<seq>`

All JSON REST endpoints expect `Content-Type: application/json` (max body `100kb`) and return structured `{ error, details? }` payloads on error.

---

## 1. Health Check

### `GET /api/health`
Public endpoint confirming the Express HTTP server is responsive.

**Response `200 OK`:**
```json
{
  "status": "ok"
}
```

---

## 2. Authentication & Authorization

Protected HTTP routes require:
```http
Authorization: Bearer <jwt_token>
```

### `POST /api/auth/signup`
Registers a new user with `role: "FAN"` and returns a signed `HS256` JWT. Public signup cannot select `ADMIN`.

**Request Body:**
```json
{
  "name": "Aditya",
  "email": "aditya@example.com",
  "password": "SecurePassword123"
}
```

**Validation Rules:**
- `name`: 2–80 characters (trimmed)
- `email`: valid email address, max 254 chars (normalized lowercase)
- `password`: 8–128 characters
- `role`: omitted or `"FAN"` only (`403` if elevated role is supplied)

**Response `201 Created`:**
```json
{
  "token": "<jwt>",
  "user": {
    "id": "...",
    "name": "Aditya",
    "email": "aditya@example.com",
    "role": "FAN"
  }
}
```

**Errors:** `400` validation failure or malformed JSON, `403` elevated role attempt, `409` duplicate email.

---

### `POST /api/auth/login`
Verifies email and bcrypt password hash (`passwordHash` is never returned).

**Response `200 OK`:** Same `{ token, user }` shape as signup.  
**Errors:** `400` validation failure, `401` invalid email or password.

---

### `GET /api/auth/me`
Protected route (`authenticate` + `authorizeRole('FAN', 'ADMIN')`) returning the authenticated user's public profile from PostgreSQL.

**Response `200 OK`:**
```json
{
  "user": {
    "id": "...",
    "name": "Aditya",
    "email": "aditya@example.com",
    "role": "FAN",
    "createdAt": "...",
    "updatedAt": "..."
  }
}
```

**Errors:** `401` missing, invalid, wrong-secret, or expired JWT.

---

### `GET /api/auth/admin-check`
Protected RBAC route (`authenticate` + `authorizeRole('ADMIN')`) returning `200 { "status": "ok", "role": "ADMIN" }` for admins, `401` if unauthenticated, and `403` for `FAN`.

---

## 3. Matches, Balls & Simulator Control

### `GET /api/matches`
Returns all matches in PostgreSQL along with authoritative `state` (including formatted `overs`) and `innings` ordered by `inningsNumber`.

**Response `200 OK`:**
```json
{
  "matches": [
    {
      "id": "demo",
      "title": "India vs Australia — Live Demo T20",
      "status": "LIVE",
      "currentInnings": 1,
      "createdAt": "...",
      "updatedAt": "...",
      "state": {
        "matchId": "demo",
        "innings": 1,
        "totalRuns": 14,
        "wickets": 1,
        "legalBalls": 6,
        "overs": "1.0",
        "runRate": 14,
        "updatedAt": "..."
      },
      "innings": [
        {
          "id": "...",
          "matchId": "demo",
          "inningsNumber": 1,
          "battingTeam": "India",
          "bowlingTeam": "Australia",
          "status": "IN_PROGRESS"
        }
      ]
    }
  ]
}
```

---

### `GET /api/matches/:id`
Returns a single match by ID (1–64 `[a-zA-Z0-9_-]`) including `state` (with `overs`) and `innings`.

**Errors:** `400` invalid match ID format, `404` match not found.

---

### `GET /api/matches/:id/balls?since=0`
Returns deliveries for match `:id` strictly after sequence number `since` (`seq > since`), ordered by ascending `seq`, including `batterName`, `bowlerName`, and persisted `aiCommentary: { status, content }`. Returns `{ matchId, since, balls: [] }` when no deliveries match.

**Query Parameters:**
- `since` (optional, default `0`): non-negative 32-bit integer (`0` to `2147483647`)

**Errors:** `400` invalid match ID or `since`, `404` match not found.

---

### `POST /api/matches/:id/simulate`
Protected endpoint (`authenticate` + `authorizeRole('ADMIN')`) controlling the per-match simulator safely without creating duplicate loops.

**Request Body (optional, defaults to `{ "action": "start" }`):**
```json
{
  "action": "start",
  "intervalMs": 3000
}
```
- `action`: `"start"`, `"stop"`, or `"status"`
- `intervalMs` (optional): integer `100`–`60000` ms

**Response `200 OK`:**
```json
{
  "matchId": "demo",
  "action": "start",
  "status": "started",
  "running": true,
  "simulator": {
    "matchId": "demo",
    "running": true,
    "inFlight": false,
    "intervalMs": 3000
  },
  "match": { "...": "..." }
}
```

**Errors:** `400` invalid ID/action/interval, `401` unauthenticated, `403` `FAN` forbidden, `404` match not found, `409` completed non-demo match.

---

### `POST /api/matches/:id/predictions`
Protected (`authenticate` + `authorizeRole('FAN')`) prediction submission endpoint. Locks once the first delivery of target `over` (`Ball.overNumber = over - 1`) commits. Returns `201 { prediction }`, `400` validation failure, `401`/`403` auth errors, `404` match missing, or `409` duplicate/locked. See [docs/PREDICTIONS.md](PREDICTIONS.md).

### `GET /api/matches/:id/predictions`
Protected (`authenticate`) endpoint returning `{ matchId, predictions }` scoped strictly to the calling user (`innings ASC, over ASC`), including `actualRuns` and `actualBucket` for scored overs.

### `GET /api/matches/:id/leaderboard`
Public endpoint returning `{ matchId, leaderboard }` sorted by `totalPoints DESC`, `correctPredictions DESC`, `totalPredictions ASC`, `displayName ASC`, `userId ASC`. Returns `userId`, `displayName`, `totalPoints`, `correctPredictions`, and `totalPredictions` (no private user fields). See [docs/PREDICTIONS.md](PREDICTIONS.md).

---

### `POST /api/matches/:id/chat`
Protected (`authenticate`) endpoint to submit a fan chat message (`{ "text": "What a fantastic six!" }`).
- **Execution Order:** Authenticate (`401`) -> Sanitize & Validate (`400`, non-empty, `<= 500` chars) -> Rate Limit (`429`, `5` msgs / `10s`) -> Gemini AI Moderation & Schema Check -> Persist (`PostgreSQL`) -> Broadcast (`/ws`).
- **Rate Limit (`429 Too Many Requests`):** `5` messages per authenticated user per `10` seconds (`InMemorySlidingWindowStore` with bounded LRU capacity `CHAT_RATE_LIMIT_MAX_KEYS=10000`, `Retry-After` and `X-RateLimit-*` headers). *Limitation: single-process in-memory quotas are not shared across multiple Node instances; swap in a Redis sorted-set Lua adapter (`REDIS_URL`) when horizontally scaling.*
- **AI Safety Moderation (Fail-Closed):** Uses `@google/genai` (`gemini-2.5-flash`) with strict JSON schema output (`ALLOW`/`BLOCK`, `category`, `reason`) and untrusted-data isolation. Blocked abuse/threats/hate returns `422` without persisting or broadcasting; provider errors/timeouts/malformed responses return `503` fail-closed.
- **Persistence & Broadcast Guarantee:** Persists in PostgreSQL first, returning `201 { message: { id, matchId, userId, name, text, createdAt } }`, and broadcasts via WebSocket **only** after commit.

### `GET /api/matches/:id/chat?limit=50&before=<messageId>`
Public paginated chat history endpoint using PostgreSQL `(matchId, createdAt)` index ordering (`limit` `1..100`, default `50`) to fetch newest messages efficiently while returning chronological ascending order (`oldest -> newest`) and excluding private user data (`email`, `passwordHash`, `role`). Returns `{ matchId, messages, pagination: { limit, hasMore, nextCursor } }`.

---

### `POST /api/matches/:id/ask`
Protected (`authenticate`) retrieval-grounded AI match assistant (`{ "question": "Who is the top scorer?" }`).
- **Limits & Security:** Validates non-empty question (`<= 300` chars), enforces per-user rate limit (`10` requests / `60s`, `429`), restricts queries strictly to approved parameterized match SQL, rejects external/historical/SQL-probe prompts honestly, validates Gemini phrasing against retrieved figures/entities, and falls back seamlessly to verified PostgreSQL facts if Gemini is unavailable or contradictory (`200 { answer, intent, status }`). See [docs/ASK_MATCH.md](ASK_MATCH.md).

---

## 4. WebSocket Real-Time Stream (`/ws`)

### Endpoint & Query Parameters
`GET /ws?matchId=<matchId>&since=<seq>` (HTTP WebSocket upgrade on the same Express HTTP server):
- `matchId` (required): 1–64 `[a-zA-Z0-9_-]` characters; must exist in PostgreSQL (`404` otherwise).
- `since` (optional, default `0`): 32-bit non-negative integer (`0`–`2147483647`) representing the highest `seq` already processed by the client.

### Authentication Handshake
Two supported token transports during HTTP upgrade:
1. Header: `Authorization: Bearer <jwt>` (CLI/Node `ws` clients).
2. Subprotocol: `Sec-WebSocket-Protocol: krikbuzz-auth, <jwt>` (browser `new WebSocket(url, ['krikbuzz-auth', token])`). The server negotiates only `"krikbuzz-auth"` in its response header so the JWT is never echoed back.

### Committed Delivery Event Format
Every replayed and live frame represents a committed PostgreSQL `Ball` row in ascending `seq` order:

```json
{
  "type": "ball",
  "seq": 25,
  "matchId": "demo",
  "innings": 1,
  "overNumber": 4,
  "delivery": 3,
  "batterRuns": 4,
  "extras": 0,
  "totalRuns": 4,
  "legal": true,
  "wicket": false
}
```

> **Note:** `extraType` (`WIDE`, `NO_BALL`, `BYE`, `LEG_BYE`) and `wicketType` are persisted in PostgreSQL and returned by `GET /api/matches/:id/balls`, while live WebSocket broadcasts follow this compact 11-field schema. Clients use REST sync/hydration for full innings/match metadata and extra/wicket classifications.

### Realtime Chat Broadcast Event (`type: "chat"`)
Sent exclusively to open subscribers of the same `matchId` **after** successful PostgreSQL persistence (`ChatMessage`):

```json
{
  "type": "chat",
  "message": {
    "id": "...",
    "userId": "...",
    "name": "Riya",
    "text": "What a fantastic six!",
    "createdAt": "2026-12-22T19:39:48.550Z"
  }
}
```

### AI Ball-by-Ball Commentary Broadcast Events (`type: "commentary"` & `"commentary_status"`)
Generated asynchronously by [`CommentaryWorkerManager`](../server/src/ai/commentaryWorker.js) from a PostgreSQL durable outbox row (`AICommentary`) **without blocking** `Ball` persistence or `ball` WebSocket delivery:

```json
{
  "type": "commentary",
  "ballSeq": 25,
  "content": "Driven through the covers for four!"
}
```

Lifecycle status transitions (`PROCESSING` or `FAILED` after retry exhaustion) emit:

```json
{
  "type": "commentary_status",
  "ballSeq": 25,
  "status": "FAILED"
}
```

### Prediction Refresh Notification (`type: "prediction_update"`)
Broadcast to `matchId` subscribers when a fan prediction is submitted or when an over completes and scores predictions atomically, allowing connected clients to refresh leaderboards and prediction results without polling:

```json
{
  "type": "prediction_update",
  "matchId": "demo",
  "innings": 1,
  "over": 4,
  "scored": true
}
```

### Replay, Heartbeats & Status Codes
- **Replay/Live Handoff:** New connections buffer live broadcasts while paginating persisted balls `since < seq <= MAX(seq)`, then flush buffered `seq > MAX(seq)` synchronously and suppress duplicates (`seq <= lastSentSeq`).
- **Heartbeats:** Server sends `ping` every `30000 ms` (`WS_HEARTBEAT_INTERVAL_MS`) and terminates silent connections on the next cycle.
- **Upgrade Reject Statuses:** `400` bad query params, `401` missing/invalid/expired JWT or missing user, `404` wrong path or unknown `matchId`, `429` global/per-match connection limit reached (`500` / `200`), `503` server shutting down or database unavailable.
- **WebSocket Close Codes:** `1001` server graceful shutdown, `1008` slow consumer (`bufferedAmount > 1 MB`), `1011` replay failure.
