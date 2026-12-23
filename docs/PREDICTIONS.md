# Krikbuzz Live — Prediction Engine Documentation (Day 4)

## 1. Prediction Rules

- **Eligibility:** Only authenticated `FAN` users (`JWT` + `role = "FAN"`) may submit predictions (`ADMIN` receives `403 Forbidden`).
- **One Prediction per Over:** A fan may submit at most **one** prediction per `(userId, matchId, innings, over)` enforced at both the service transaction layer and PostgreSQL unique constraint `Prediction_userId_matchId_innings_over_key`.
- **Allowed Buckets:** Every prediction chooses one run-range bucket representing total runs scored in that over (including **all extras** — wides, no-balls, byes, leg-byes, and batter runs):
  - `0-5` (0 to 5 total runs)
  - `6-10` (6 to 10 total runs)
  - `11+` (11 or more total runs)
- **Consistent Over Numbering:**
  - `Prediction.over` uses **1-based** cricket over numbering (`1` to `20`).
  - `Ball.overNumber` in PostgreSQL uses **0-based** indexing (`0` to `19`, e.g., `0.1`–`0.6`).
  - Canonical conversion ([`predictionService.js`](../server/src/services/predictionService.js)): `Ball.overNumber = Prediction.over - 1` (Over `1` = balls with `overNumber = 0`; Over `6` = balls with `overNumber = 5`).

---

## 2. Prediction Locking Mechanism

Predictions rely strictly on **authoritative PostgreSQL database state**, never frontend clocks:

1. **Consistent Row-Lock Ordering:** Both `scoringService.applyDeliveryInTransaction` and `predictionService.submitPrediction` execute inside `prisma.$transaction` acquiring locks in identical order:
   1. `SELECT id, status, "currentInnings" FROM "Match" WHERE id = $1 FOR UPDATE`
   2. `SELECT "matchId", innings, "legalBalls" FROM "MatchState" WHERE "matchId" = $1 FOR UPDATE`
   This serializes concurrent delivery writes and prediction submissions without deadlocks.
2. **Lock Triggers (HTTP `409 Conflict`):**
   - **Match completed:** `Match.status === 'COMPLETED'`.
   - **Innings completed or past:** `innings < Match.currentInnings`, `Innings.status === 'COMPLETED'`, or `Match.status === 'INNINGS_BREAK'` for `currentInnings`. *(Predicting future `innings: 2` during `INNINGS_BREAK` or Innings 1 remains allowed until Innings 2 balls begin.)*
   - **First delivery of target over committed:** Either `MatchState.innings === innings && Math.floor(legalBalls / 6) > (over - 1)` OR PostgreSQL contains any `Ball` row for `(matchId, innings)` with `overNumber >= (over - 1)` — including illegal opening deliveries such as an opening `WIDE` (`overNumber = targetOverNumber, delivery = 0`).
3. **Final Duplicate Guard:** PostgreSQL's unique index (`Prediction_userId_matchId_innings_over_key`) rejects concurrent identical submissions with `P2002`, mapped cleanly to HTTP `409 Conflict`.

---

## 3. Deterministic Scoring & Idempotency

Whenever the 6th legal delivery of an over commits inside `scoringService.applyDeliveryInTransaction` (`nextScore.overCompleted === true`), `scoreCompletedOverInTransaction(tx, ...)` executes inside the **exact same database transaction**:

1. **Over Run Aggregation (Includes Extras):** Sums `totalRuns` (`batterRuns + extras`) across every committed `Ball` row matching `(matchId, innings, overNumber = over - 1)` after verifying `legalBallsCount === 6`.
2. **Bucket Conversion (`runsToBucket`):**
   - `0 <= totalRuns <= 5` -> `'0-5'` (index `0`)
   - `6 <= totalRuns <= 10` -> `'6-10'` (index `1`)
   - `totalRuns >= 11` -> `'11+'` (index `2`)
3. **Points Allocation (`calculatePredictionPoints`):** Using `distance = Math.abs(bucketIndex(predicted) - bucketIndex(actual))`:
   - `distance === 0` (Exact match) -> **`10` points**
   - `distance === 1` (Adjacent bucket, e.g., `'0-5'` vs `'6-10'`, or `'6-10'` vs `'11+'`) -> **`3` points**
   - `distance === 2` (`'0-5'` vs `'11+'`) -> **`0` points**
4. **Idempotency (`scoredAt` Guard):** `Prediction.scoredAt` defaults to `NULL` until scored. `scoreCompletedOverInTransaction` locks pending rows (`WHERE ... AND "scoredAt" IS NULL FOR UPDATE`) and updates only `scoredAt: null` rows, setting `points` and `scoredAt = now()`. Reprocessing an already-scored over matches `0` pending rows (`scoredCount: 0, alreadyScored: true`) and never awards points twice—even for `0`-point misses.

---

## 4. API Examples

### `POST /api/matches/:id/predictions`
Protected (`Authorization: Bearer <jwt>`, `FAN` only).

**Request:**
```json
{
  "innings": 1,
  "over": 6,
  "bucket": "6-10"
}
```

**Response `201 Created`:**
```json
{
  "prediction": {
    "id": "ef780e13-c18b-4a53-808f-758ffa6073f3",
    "userId": "...",
    "matchId": "demo",
    "innings": 1,
    "over": 6,
    "bucket": "6-10",
    "points": 0,
    "scoredAt": null,
    "createdAt": "2026-12-22T19:36:10.000Z"
  }
}
```

**Errors:** `400` invalid match ID / bucket / innings / over, `401` unauthenticated, `403` `ADMIN` user forbidden, `404` match not found, `409` duplicate submission or target over/innings/match locked.

---

### `GET /api/matches/:id/predictions`
Protected (`Authorization: Bearer <jwt>`). Returns only the authenticated user's predictions for match `:id` ordered by `innings ASC, over ASC`, including `actualRuns` and `actualBucket` for completed/scored overs (`null` while pending).

**Response `200 OK`:**
```json
{
  "matchId": "demo",
  "predictions": [
    {
      "id": "ef780e13-c18b-4a53-808f-758ffa6073f3",
      "userId": "...",
      "matchId": "demo",
      "innings": 2,
      "over": 11,
      "bucket": "6-10",
      "points": 3,
      "scoredAt": "2026-12-22T19:36:25.472Z",
      "actualRuns": 14,
      "actualBucket": "11+",
      "createdAt": "2026-12-22T19:36:10.000Z"
    }
  ]
}
```

---

### `GET /api/matches/:id/leaderboard`
Public endpoint returning aggregated public match standings (never exposes `email`, `passwordHash`, or `role`), sorted deterministically by:
1. `totalPoints` descending
2. `correctPredictions` (exact `10`-point hits) descending
3. `totalPredictions` ascending -> `displayName` ascending -> `userId` ascending

**Response `200 OK`:**
```json
{
  "matchId": "demo",
  "leaderboard": [
    {
      "rank": 1,
      "userId": "d7f65f58-85a8-4f77-bb18-1b9daa04d7bb",
      "displayName": "Rohan Fan",
      "totalPoints": 20,
      "correctPredictions": 2,
      "totalPredictions": 2
    }
  ]
}
```
