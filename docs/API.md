# Krikbuzz Live — API Reference (Day 2)

**Base URL:** `http://localhost:<PORT>/api` (default `PORT=5000`; use `5001` on macOS if AirPlay Receiver occupies `5000`)

All JSON endpoints expect `Content-Type: application/json` for request bodies and return consistent `{ error, details? }` structures on failure.

---

## 1. Health Check

### `GET /api/health`
Public endpoint confirming the Express server is responsive.

**Response `200 OK`:**
```json
{
  "status": "ok"
}
```

---

## 2. Authentication & Authorization

Protected routes require the header:
```http
Authorization: Bearer <jwt_token>
```

### `POST /api/auth/signup`
Registers a new user with `role: "FAN"` and returns a signed JWT. Public signup cannot assign `ADMIN`.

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
- `email`: valid email address (normalized lowercase)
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

**Errors:** `400` validation failure, `403` elevated role attempt, `409` duplicate email.

---

### `POST /api/auth/login`
Verifies email and bcrypt password hash, returning a signed JWT and public profile.

**Request Body:**
```json
{
  "email": "aditya@example.com",
  "password": "SecurePassword123"
}
```

**Response `200 OK`:**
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

**Errors:** `400` validation failure, `401` invalid email or password.

---

### `GET /api/auth/me`
Protected route (`authenticate` + `authorizeRole('FAN', 'ADMIN')`). Returns the authenticated user's public profile from PostgreSQL (`passwordHash` is never returned).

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

**Errors:** `401` missing, invalid, or expired JWT.

---

### `GET /api/auth/admin-check`
Protected RBAC route (`authenticate` + `authorizeRole('ADMIN')`) verifying admin-only authorization.

**Response `200 OK`:**
```json
{
  "status": "ok",
  "role": "ADMIN"
}
```

**Errors:** `401` unauthenticated, `403` authenticated as `FAN`.

---

## 3. Matches & Ball History

### `GET /api/matches`
Returns all matches stored in PostgreSQL along with their `MatchState` and `Innings`.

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
        "totalRuns": 0,
        "wickets": 0,
        "legalBalls": 0,
        "runRate": 0,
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
Returns a single match by ID (e.g., `/api/matches/demo`) including `state` and `innings`.

**Validation:** `:id` must be 1–64 alphanumeric, underscore, or hyphen characters (`400` otherwise).

**Response `200 OK`:**
```json
{
  "match": {
    "id": "demo",
    "title": "India vs Australia — Live Demo T20",
    "status": "LIVE",
    "currentInnings": 1,
    "state": { "..." : "..." },
    "innings": [ "..." ]
  }
}
```

**Errors:** `400` invalid ID format, `404` match not found.

---

### `GET /api/matches/:id/balls?since=0`
Returns deliveries for match `:id` strictly after sequence number `since` (`seq > since`), ordered by ascending `seq`. Returns an empty array `[]` when no matching deliveries exist.

**Query Parameters:**
- `since` (optional, default `0`): non-negative 32-bit integer (`0` to `2147483647`)

**Response `200 OK`:**
```json
{
  "matchId": "demo",
  "since": 0,
  "balls": []
}
```

**Errors:** `400` invalid match ID or invalid `since`, `404` match not found.
