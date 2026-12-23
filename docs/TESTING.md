# Krikbuzz Live — Testing & Verification Guide (Day 4)

This document records the automated unit/integration test suites, 50-client WebSocket load test harness, and live Chromium browser verification through Day 4.

---

## 1. Automated Test Inventory

### Backend Suite (`server/`)
Run all backend suites against PostgreSQL using Node's built-in test runner:

```bash
cd server
npm test
# Runs: node --test tests/**/*.test.js
```

**Latest Verified Result:** `92 / 92` passed across `26` suites (`0` failed, `0` skipped), plus `npx prisma validate` and `npx prisma migrate status` (`4` migrations up to date).

| File | Suites & Verified Coverage |
|---|---|
| [`server/tests/database.test.js`](../server/tests/database.test.js) | `7` tests across `3` suites — seeded `demo` match/state/innings integrity, bcrypt user persistence, duplicate email (`P2002`), invalid FK rejection, duplicate `(matchId, seq)` / prediction / commentary rejection, cascade deletes. |
| [`server/tests/day2.test.js`](../server/tests/day2.test.js) | `19` tests across `4` suites — `GET /api/health`, signup (`201`, role escalation `403`, duplicate `409`, invalid email/password `400`, malformed JSON `400`), login (`200`, wrong password/email `401`), JWT expiry/invalid/wrong-secret (`401`), `FAN` vs `ADMIN` RBAC, `GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=...`. |
| [`server/tests/scoring.test.js`](../server/tests/scoring.test.js) | `15` tests across `2` suites — cricket delivery rules (dot, single, 4, 6, wide, no-ball, bye, leg-bye, wicket), 6-legal-ball over completion, run rate = `totalRuns / (legalBalls / 6)`, sequence `[1, 4, wide, 0, 6, wicket, 2]` -> `14/1 (1.0 ov)`, rollback, concurrent `seq` allocation, and innings transition. |
| [`server/tests/simulator.test.js`](../server/tests/simulator.test.js) | `7` tests across `2` suites — simulator idempotency, `<= 3s` tick persistence, restart continuity, innings/completion handling, transient DB backoff recovery, realistic delivery + player generation, and `POST /api/matches/:id/simulate` RBAC (`401`, `403`, `200`). |
| [`server/tests/websocket.test.js`](../server/tests/websocket.test.js) | `7` tests across `2` suites — Bearer & subprotocol auth on `/ws`, query/match validation (`400`/`404`), JWT rejection (`401`), multi-client fanout, duplicate suppression, stale heartbeat cleanup, connection caps (`429`), post-commit-only broadcast, and `1001` shutdown close. |
| [`server/tests/replay.test.js`](../server/tests/replay.test.js) | `7` tests across `1` suite — reconnect replay (`21–24` -> live `25`), race-condition ball during replay/live handoff, duplicate/out-of-order suppression, disconnect mid-replay cleanup, server restart recovery, concurrent reconnects, and empty replay. |
| [`server/tests/prediction.test.js`](../server/tests/prediction.test.js) | `6` tests across `2` suites — `FAN`-only predictions, `0-5`/`6-10`/`11+` validation, duplicate (`409`) & concurrent duplicate protection (`P2002`), over-start & innings/match locking, extras included in over totals, exact (`10`), adjacent (`3`), miss (`0`) scoring, `scoredAt` idempotency, atomic rollback on ball-6 failure, and deterministic leaderboard sorting. |
| [`server/tests/chat.test.js`](../server/tests/chat.test.js) | `7` tests across `2` suites — `InMemorySlidingWindowStore` (`5` msgs / `10s`, window reset, LRU eviction), HTML/script sanitization, `<= 500` char validation (`400`), `401` auth, `429` burst concurrency, multi-user same-match WS `chat` broadcast, cross-match isolation, DB failure non-broadcast, and chronological cursor pagination. |
| [`server/tests/moderation.test.js`](../server/tests/moderation.test.js) | `6` tests across `2` suites — schema/prompt-injection validation, harmless cricket banter (`ALLOW` -> `201`), harassment/threats/hate (`BLOCK` -> `422` without persisting/broadcasting), malformed JSON (`503`), Gemini timeout (`503`), `429` provider rate limit (`503`), and provider outage (`503` fail-closed). |
| [`server/tests/commentary.test.js`](../server/tests/commentary.test.js) | `6` tests across `2` suites — strict ball-input extraction & contradiction rejection, durable outbox creation inside ball transaction (`ON CONFLICT DO NOTHING`), exponential backoff retries (`20ms -> 40ms`) & `FAILED` exhaustion, stranded `PROCESSING` restart recovery, and non-blocking `ball` delivery while Gemini is slow (`400ms`) or unavailable. |
| [`server/tests/askMatch.test.js`](../server/tests/askMatch.test.js) | `5` tests across `2` suites (covering 13 scenarios) — intent classification, `validateAnswerAgainstFacts` contradiction/omission checks, top scorer/runs/wickets/run-rate/sixes/fours/previous-over DB parity, `EMPTY_MATCH`, `0` vs `MISSING_DATA` distinction, IPL historical refusal, SQL/prompt-injection blocking, timeout fallback, contradictory AI fallback, simulator player persistence, and `429` (`10/min`) rate limiting. |

### Frontend Checks (`client/`)

```bash
cd client
npm run lint                                   # oxlint across 21 files
node --test src/utils/scoreboardState.test.js  # 5 unit tests
npm run build                                  # Vite production bundle
```

**Latest Verified Results:**
- **Lint (`oxlint`):** `0` warnings, `0` errors across `21` files (`104` rules).
- **Unit tests (`scoreboardState.test.js`):** `5 / 5` passed:
  - Sequence `1, 4, wide, 0, 6, wicket, 2` updates runs, wickets, legal balls, overs, and rejects duplicate `seq`.
  - Sequence gap detection triggers replay recovery without duplicates.
  - Demo match rollover (`seq === 1` after higher `seq`) sets `needsResetSync`.
  - `applyCommentaryEventToBalls` updates `PROCESSING`, `READY`, and `FAILED` states non-blockingly without overwriting `READY` lines.
  - `mergeChatMessages` deduplicates chronologically and `computeOverTargetState` mirrors backend prediction lock rules.
- **Production build (`vite build`):** Completed cleanly (`2310` modules transformed, emitted `dist/index.html`, CSS, and JS assets).

---

## 2. WebSocket 50-Client Load Test

```bash
cd server
LOAD_TEST_PORT=5059 npm run loadtest
```

Spawns a real `node src/server.js` backend with `SIMULATOR_INTERVAL_MS=3000`, creates 50 authenticated `FAN` users, tests 10/25/50 clients, 50 simultaneous reconnects, partial disconnect recovery, slow TCP consumers (`_socket.pause()` for `4000 ms`), and `SIGTERM` shutdown, then cleans up temporary test users. See [docs/PERFORMANCE.md](PERFORMANCE.md) for measured metrics.

---

## 3. Live Browser End-to-End Verification

### Day 3 Live Scoreboard Verification
Verified in Chromium against a live PostgreSQL-backed backend (`PORT=5001`, `SIMULATOR_INTERVAL_MS=2000`) with `0` console errors and `0` failed requests across HomePage, Signup, live updates (`seq 109` -> `seq 116`), reload recovery (`seq 122`), offline retry, and mobile (`375x812`) layout.

### Day 4 Interactive Features Verification
Verified in Chromium (`1440x900` Desktop, `768x1024` Tablet, and `390x844` Mobile) against a live PostgreSQL + Express 5 + WebSocket showcase backend (`http://127.0.0.1:4177` -> `http://127.0.0.1:5009`) with zero unexpected console/network errors and zero horizontal overflow:
1. **HomePage & Auth:** Verified `API Online`, real PostgreSQL matches, `Live` Gemini AI pillar, and `/login` redirect.
2. **Over Predictions & Leaderboard:** Verified Over 1 scored result (`Exact Match • Actual 15 runs (11+)`, `+10 pts`), Over 2 locked controls, Over 3 submission locking subsequent controls (`Locked • Submitted (6-10)`), and live Leaderboard update (`#1 Aarav Fan` `1 / 2`, `10 pts`; `#2 Meera Rival` `0 / 1`, `3 pts`).
3. **Moderated Live Fan Chat:** Verified initial history, HTTP `422` AI moderation rejection without appending blocked text, single-submit `Enter` delivery (`201`) with username/timestamp, and HTTP `429` burst rate-limit banner.
4. **AI Ball Commentary & Live WS Update:** Verified `AI Ready`, `AI Failed`, `AI Generating…`, and `AI Pending` states, plus live `seq #9` WebSocket delivery (`25/1`, `1.2 Overs`, `RR 18.75`, `Live Connected (seq 9)`) rendering `ball-row-9` immediately and updating live to `AI Ready` without reload.
5. **Ask the Match Assistant:** Verified chip & `Enter` single-submit DB-grounded answers (`Virat Kohli` `8 runs`, Over 1 summary `15 runs`, `25 runs` after live `seq #9`) and `UNSUPPORTED` refusal for historical IPL trivia.
