# Krikbuzz Live — Testing & Verification Guide (Day 3)

This document records the automated test suites, 50-client load test harness, and live browser UI verification performed through Day 3.

---

## 1. Automated Test Inventory

### Backend Suite (`server/`)
Run all backend suites against PostgreSQL using Node's built-in test runner:

```bash
cd server
npm test
# Runs: node --test tests/**/*.test.js
```

**Latest Verified Result:** `62 / 62` passed across `14` suites (`0` failed, `0` skipped), plus `npx prisma validate` passing cleanly.

| File | Suites & Verified Coverage |
|---|---|
| [`server/tests/database.test.js`](../server/tests/database.test.js) | `7` tests across `3` suites — seeded `demo` match/state/innings integrity, bcrypt user persistence, duplicate email (`P2002`), invalid FK rejection, duplicate `(matchId, seq)` / prediction / commentary rejection, cascade deletes. |
| [`server/tests/day2.test.js`](../server/tests/day2.test.js) | `19` tests across `4` suites — `GET /api/health`, signup (`201`, role escalation `403`, duplicate `409`, invalid email/password `400`, malformed JSON `400`), login (`200`, wrong password/email `401`), JWT expiry/invalid/wrong-secret (`401`), `FAN` vs `ADMIN` RBAC, `GET /api/matches`, `GET /api/matches/:id`, `GET /api/matches/:id/balls?since=...` (empty arrays & strict `>` ordering). |
| [`server/tests/scoring.test.js`](../server/tests/scoring.test.js) | `15` tests across `2` suites — dot ball, single, 4, 6, wide (`batterRuns=0`, `extras>=1`, illegal), no-ball (illegal + batter runs), bye/leg-bye (legal), wicket (preserves legal status), 6-legal-ball over completion + extra ball after wide, run rate = `totalRuns / (legalBalls / 6)`, sequence `[1, 4, wide, 0, 6, wicket, 2]` -> `14/1 (1.0 ov, 6 legal)`, transaction rollback, concurrent `seq` allocation (`[1, 2, 3, 4]`), and innings transition (`INNINGS_BREAK` -> Innings 2). |
| [`server/tests/simulator.test.js`](../server/tests/simulator.test.js) | `7` tests across `2` suites — simulator idempotency (no duplicate loops), `<= 3s` tick persistence and scoreboard growth, restart continuity without resetting `seq`, innings/completion handling, transient DB backoff recovery, realistic delivery generation, and `POST /api/matches/:id/simulate` (`401`, `403 FAN`, `200 ADMIN`, `400`, `404`, `409`). |
| [`server/tests/websocket.test.js`](../server/tests/websocket.test.js) | `7` tests across `2` suites — Bearer & subprotocol auth on `/ws`, query/match validation (`400`/`404`), JWT rejection (`401`), multi-client fanout with identical ordered payloads, duplicate suppression, client disconnect/stale heartbeat cleanup, connection caps (`429`), post-commit-only broadcast, and `1001` shutdown close. |
| [`server/tests/replay.test.js`](../server/tests/replay.test.js) | `7` tests across `1` suite (`1–9` scenarios) — reconnect replay (`21–24` -> live `25`), race-condition ball generated *during* replay/live handoff (`onAfterHighWaterMark` hook), duplicate/out-of-order suppression, disconnect mid-replay cleanup, server restart recovery, concurrent reconnects, non-duplicate repeated reconnects, empty replay, and invalid query handling. |

*(Note: Total individual `it()` cases reported by `node --test`: `62` across `14` `describe()` suites.)*

### Frontend Checks (`client/`)

```bash
cd client
npm run lint                                   # oxlint across 17 files
node --test src/utils/scoreboardState.test.js  # 3 unit tests
npm run build                                  # Vite production bundle
```

**Latest Verified Results:**
- **Lint (`oxlint`):** `0` warnings, `0` errors across `17` files.
- **Unit tests (`scoreboardState.test.js`):** `3 / 3` passed:
  - Sequence `1, 4, wide, 0, 6, wicket, 2` updates runs, wickets, legal balls, overs, and rejects duplicate `seq`.
  - Sequence gap detection triggers replay recovery without duplicates.
  - Demo match rollover (`seq === 1` after higher `seq`) sets `needsResetSync`.
- **Production build (`vite build`):** Completed cleanly (`2306` modules transformed, emitted `dist/index.html`, CSS, and JS assets).

---

## 2. WebSocket 50-Client Load Test

```bash
cd server
LOAD_TEST_PORT=5059 npm run loadtest
```

Spawns a real `node src/server.js` backend with `SIMULATOR_INTERVAL_MS=3000`, creates 50 authenticated `FAN` users, tests 10/25/50 clients, 50 simultaneous reconnects, partial disconnect recovery, slow TCP consumers (`_socket.pause()` for `4000 ms`), and `SIGTERM` shutdown, then cleans up temporary test users. See [docs/PERFORMANCE.md](PERFORMANCE.md) for measured metrics.

---

## 3. Live Browser End-to-End Verification

Verified in Chromium against a live PostgreSQL-backed backend (`PORT=5001`, `SIMULATOR_INTERVAL_MS=2000`) and Vite dev server (`http://localhost:5176`), with `0` console errors and `0` failed network requests:

1. **Error / Offline State:** Verified `API Offline`, `Disconnected • Sign in for Live WS`, `Unable to load match data`, and `Retry` button when backend requests failed (`ERR_UNSAFE_PORT` on test port `5060` before switching to `5001`).
2. **Home Page (`/` at `1280x800`):** Verified `API Online` status and live database card (`"India vs Australia — Live Demo T20"`, `156/2 (15.4 ov)`).
3. **Auth Flow (`/signup` -> `/matches`):** Registered a temporary account, redirected to `/matches`, verified authenticated Navbar state (`Sign Out`), and removed the temporary test user afterward.
4. **Live Scoreboard Stream (`1280x800`):** Observed automatic updates without page reload from `Live Connected (seq 109)` (`162/2`, `16.2 Overs`, RR `9.92`) to `Live Connected (seq 116)` (`178/2`, `17.1 Overs`, RR `10.37`) with `30` timeline entries and `0` duplicate `Seq #` rows.
5. **Page Reload Recovery:** Reloading `/matches` re-established `Live Connected (seq 122)` and restored `189/2 (18.1 Overs, RR 10.40)` with `0` duplicate `Seq #` rows.
6. **Mobile Responsiveness (`375x812`):** Verified compact header (`Open menu`), live tick progression (`seq 126` -> `seq 133`), and zero horizontal overflow (`minLeft = 0`, `maxRight = 375`).
