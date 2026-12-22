# Krikbuzz Live — WebSocket Load & Performance Report (Day 3)

## 1. Test Environment & Machine Specifications

- **Latest Verified Audit Run:** 2026-12-23 (macOS local benchmark)
- **Machine:** Apple Silicon (`arm64`), `8` CPU cores, `16 GB` RAM (`17,179,869,184` bytes)
- **Operating System:** macOS `27.2.1`
- **Runtime:** Node.js `v26.12.0` (`npm 11.20.0`)
- **Database:** PostgreSQL `18.4` (Homebrew, local TCP `localhost:5432`)
- **Target Backend:** Actual [`server/src/server.js`](../server/src/server.js) child process running Express 5, Prisma `7.10.1` (`@prisma/adapter-pg`), `MatchSimulatorManager` (`SIMULATOR_INTERVAL_MS=3000`), and `ws` `8.23.4` (`WebSocketHub`)
- **Load Test Runner:** [`server/scripts/wsLoadTest.js`](../server/scripts/wsLoadTest.js) (`LOAD_TEST_PORT=5059 npm run loadtest`)

---

## 2. Test Methodology

1. **Real Authentication & Persistence:** The harness launches the unmodified backend process (`node src/server.js`), registers `50` real `FAN` accounts via `POST /api/auth/signup` (obtaining valid `HS256` JWTs), and connects clients over `ws://127.0.0.1:5059/ws?matchId=demo&since=<seq>` using the `krikbuzz-auth` WebSocket subprotocol.
2. **Synchronized Commit-to-Client Latency Measurement:**
   - Simulator delivery interval (`3000 ms`) is **not** included in delivery latency.
   - Immediately after `await this.recordDelivery(...)` commits in PostgreSQL (and *before* `this.onBallRecorded(result.ball)` begins broadcasting), `matchSimulator.js` captures `commitHrNs = process.hrtime.bigint()`.
   - Because macOS `process.hrtime.bigint()` reads the shared OS monotonic clock across parent and child processes on the same machine, each client records `recvHrNs = process.hrtime.bigint()` in its `message` handler and calculates exact commit-to-client latency as `(recvHrNs - commitHrNs) / 1e6` ms.
3. **Reconnect & Slow-Network Isolation:**
   - In reconnect scenarios (`50 Simultaneous Reconnects` and `Partial Disconnect & Reconnect`), completeness (`0` missing, `0` duplicates, `0` ordering errors) is validated across all pre-disconnect, offline-replayed, and post-reconnect deliveries; reported latency percentiles cover live deliveries only so multi-second intentional offline downtime is not conflated with live broadcast latency.
   - In the slow-network scenario, 5 client TCP sockets call `ws._socket.pause()` for `4000 ms` (`> 3000 ms` simulator tick interval) while 15 healthy clients stay unpaused.

---

## 3. Actual Load Test Results (Latest Verified Run)

### Summary Table

| Scenario | Attempted / Connected | Success Rate | Balls Generated | Events Received / Expected | Missing | Duplicates | Ordering Errors | p50 (ms) | p95 (ms) | p99 (ms) | Max (ms) | Server RSS (MB) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| 10 Concurrent Clients | 10 / 10 | 100% | 3 | 30 / 30 | 0 | 0 | 0 | 2.487 | 3.433 | 3.590 | 3.590 | 107.56 → 119.89 |
| 25 Concurrent Clients | 25 / 25 | 100% | 3 | 75 / 75 | 0 | 0 | 0 | 0.689 | 1.232 | 1.321 | 1.321 | 119.97 → 131.58 |
| 50 Concurrent Clients | 50 / 50 | 100% | 4 | 200 / 200 | 0 | 0 | 0 | 0.805 | 1.506 | 1.602 | 1.628 | 132.28 → 125.42 |
| 50 Simultaneous Reconnects + Replay | 50 / 50 | 100% | 6 (`2` offline + `4` live) | 300 / 300 | 0 | 0 | 0 | 0.916 | 4.168 | 4.281 | 4.309 | — |
| Partial Disconnect & Reconnect (10 of 25) | 10 / 10 | 100% | 6 (`2` offline + `4` live) | 60 / 60 | 0 | 0 | 0 | 0.318 | 1.070 | 1.084 | 1.084 | — |
| Slow Network Simulation — Fast Clients (15) | 15 / 15 | 100% | 3 | 45 / 45 | 0 | 0 | 0 | 0.442 | 1.390 | 1.435 | 1.435 | 149.56 → 150.73 |
| Slow Network Simulation — TCP-Paused Clients (5) | 5 / 5 | 100% | 3 | 15 / 15 | 0 | 0 | 0 | 0.570 | 1395.676 | 1395.676 | 1395.676 | 149.56 → 150.73 |

### Graceful Server Shutdown (50 Active Clients)
- **Clients connected before `SIGTERM`:** `50`
- **Clients closed cleanly with WebSocket code `1001`:** `50 / 50` (`100%`)
- **Server exit code:** `0`
- **Total shutdown duration (`SIGTERM` → exit):** `111 ms`
- **Server RSS at 50 clients before shutdown:** `150.78 MB`

---

## 4. Latency & Sub-Second Requirement Assessment

- **Healthy Loopback Clients (`10`, `25`, `50` clients + `50` simultaneous reconnects):**
  - Across all `545` live delivery samples on healthy local connections (`30 + 75 + 200 + 200 + 40`), commit-to-client latency ranged from `0.120 ms` (`min`) to **`4.309 ms` (`max`)**, with `p50` between `0.318 ms` and `2.487 ms` and `p99` at most `4.281 ms`.
  - Under local loopback conditions (`127.0.0.1`, up to `50` concurrent clients), the `< 1 second` (`1000 ms`) commit-to-client delivery target is **satisfied**.
- **Slow Network Clients & Real-World Caveat:**
  - The 5 intentionally TCP-paused (`4000 ms`) client sockets experienced `p95` / `p99` / `max` receipt latency of **`1395.676 ms`** (> 1 second), confirming that stalled consumers incur their own socket delivery delay while the 15 concurrent fast clients stay unaffected (`max: 1.435 ms`).
  - Because these tests executed over local macOS loopback without WAN RTT, TLS termination overhead, or >50 connections, WAN latency should be re-measured after cloud deployment.

---

## 5. Observed Bottlenecks, Failed Cases & Improvements

- **Failed Scenarios:** `0` failed; all 7 scenarios achieved `100%` connection success, `0` missing events, `0` duplicate events, and `0` ordering errors.
- **Evidence-Based Scaling Considerations:**
  1. **Per-Client `JSON.stringify` Inside `sendBallToClient`:** `wsHub.js` serializes `JSON.stringify(formatBallBroadcast(ball))` once per recipient inside the `broadcastBall` loop. At 50 clients total latency is `~0.8 ms`; pre-serializing once per committed delivery before iterating would reduce CPU allocations at `1,000+` connections per match.
  2. **Simultaneous Reconnect Replay Queries (50× handshake + `MAX(seq)` + `findMany`):** Handled in single-digit milliseconds at 50 clients (`max` `4.309 ms`), though client jitter (`±25%` on backoff) or shared short-window replay caching would smooth DB spikes at higher concurrency.
  3. **RSS Growth Across Run (`107.56 MB` → `150.78 MB`):** Expected V8 + Prisma working-set allocation across 50 user signups and WebSocket lifecycle scenarios.
  4. **Authentication CPU Cost (`bcryptjs`):** `cost = 10` password hashing during bulk signup/login is CPU-bound on libuv workers; rate limiting is recommended before production exposure.
