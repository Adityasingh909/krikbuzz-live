const { spawn, execSync } = require('child_process');
const path = require('path');
const { WebSocket } = require('ws');

const env = require('../src/config/env');
const { getPrismaClient, disconnectDatabase } = require('../src/config/prisma');

const SERVER_DIR = path.resolve(__dirname, '..');
const TEST_PORT = Number(process.env.LOAD_TEST_PORT || 5058);
const MATCH_ID = 'demo';
const WS_AUTH_PROTOCOL = 'krikbuzz-auth';
const RUN_ID = `load-${Date.now()}`;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function percentile(sortedValues, p) {
  if (sortedValues.length === 0) {
    return 0;
  }
  const index = Math.ceil((p / 100) * sortedValues.length) - 1;
  const clamped = Math.max(0, Math.min(sortedValues.length - 1, index));
  return Number(sortedValues[clamped].toFixed(3));
}

function computeLatencyStats(samplesMs) {
  if (samplesMs.length === 0) {
    return { count: 0, min: 0, mean: 0, p50: 0, p95: 0, p99: 0, max: 0 };
  }
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    count: sorted.length,
    min: Number(sorted[0].toFixed(3)),
    mean: Number((sum / sorted.length).toFixed(3)),
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    max: Number(sorted[sorted.length - 1].toFixed(3)),
  };
}

function readProcessRssMb(pid) {
  try {
    const out = execSync(`ps -o rss= -p ${pid}`, { encoding: 'utf8' }).trim();
    const kb = Number(out);
    return Number.isFinite(kb) ? Number((kb / 1024).toFixed(2)) : null;
  } catch {
    return null;
  }
}

async function startRealBackendProcess({ intervalMs = 3000 } = {}) {
  const commitMap = new Map(); // seq -> BigInt commitHrNs
  const serverLogs = [];
  let stdoutBuffer = '';

  const child = spawn(process.execPath, ['src/server.js'], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PORT: String(TEST_PORT),
      SIMULATOR_ENABLED: 'true',
      SIMULATOR_INTERVAL_MS: String(intervalMs),
      CLIENT_URL: 'http://localhost:5173',
      AUTH_SIGNUP_RATE_LIMIT_MAX: '200',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  child.stdout.on('data', (chunk) => {
    stdoutBuffer += chunk.toString();
    const lines = stdoutBuffer.split('\n');
    stdoutBuffer = lines.pop() || '';
    for (const line of lines) {
      serverLogs.push(line);
      if (line.startsWith('[Simulator] ')) {
        try {
          const parsed = JSON.parse(line.slice('[Simulator] '.length));
          if (
            parsed.message === 'Recorded simulated delivery' &&
            Number.isInteger(parsed.seq) &&
            parsed.commitHrNs
          ) {
            commitMap.set(parsed.seq, BigInt(parsed.commitHrNs));
          }
        } catch {
          // Ignore non-JSON lines.
        }
      }
    }
  });

  child.stderr.on('data', (chunk) => {
    serverLogs.push(`[STDERR] ${chunk.toString().trim()}`);
  });

  const baseHttpUrl = `http://127.0.0.1:${TEST_PORT}`;
  const baseWsUrl = `ws://127.0.0.1:${TEST_PORT}`;

  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch(`${baseHttpUrl}/api/health`);
      if (res.ok) {
        return {
          child,
          baseHttpUrl,
          baseWsUrl,
          commitMap,
          serverLogs,
        };
      }
    } catch {
      // Wait for server listen.
    }
    await sleep(150);
  }

  child.kill('SIGKILL');
  throw new Error('Backend failed to start within timeout');
}

async function stopBackendProcess(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) {
      resolve({ exitCode: child.exitCode, signal: child.signalCode });
      return;
    }
    const timeout = setTimeout(() => {
      child.kill('SIGKILL');
    }, 5000);
    child.once('exit', (code, signal) => {
      clearTimeout(timeout);
      resolve({ exitCode: code, signal });
    });
    child.kill('SIGTERM');
  });
}

async function createLoadTestUsers(baseHttpUrl, count) {
  const tokens = [];
  const emails = [];
  for (let i = 0; i < count; i += 1) {
    const email = `${RUN_ID}-fan-${i}@krikbuzz.test`;
    emails.push(email);
    const res = await fetch(`${baseHttpUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `Load Fan ${i}`,
        email,
        password: 'LoadTestPassword123',
      }),
    });
    const body = await res.json();
    if (!res.ok) {
      throw new Error(`Signup failed (${res.status}): ${body.error}`);
    }
    tokens.push(body.token);
  }
  return { tokens, emails };
}

function createTrackedClient(wsUrl, token, initialSince, { pauseMs = 0 } = {}) {
  return new Promise((resolve) => {
    const state = {
      connected: false,
      connectError: null,
      closeCode: null,
      lastSeq: initialSince,
      receivedSeqs: [],
      receivedReceipts: [], // { seq, recvHrNs }
      duplicateEvents: 0,
      orderingErrors: 0,
      seenSet: new Set(),
      ws: null,
    };

    const ws = new WebSocket(`${wsUrl}&since=${initialSince}`, [
      WS_AUTH_PROTOCOL,
      token,
    ]);
    state.ws = ws;

    let settled = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        resolve(state);
      }
    };

    ws.on('open', () => {
      state.connected = true;
      if (pauseMs > 0 && ws._socket && typeof ws._socket.pause === 'function') {
        ws._socket.pause();
        setTimeout(() => {
          if (ws._socket && typeof ws._socket.resume === 'function') {
            ws._socket.resume();
          }
        }, pauseMs);
      }
      finish();
    });

    ws.on('message', (raw) => {
      const recvHrNs = process.hrtime.bigint();
      let msg;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (msg.type !== 'ball' || typeof msg.seq !== 'number') {
        return;
      }

      if (state.seenSet.has(msg.seq)) {
        state.duplicateEvents += 1;
        return;
      }
      if (msg.seq <= state.lastSeq) {
        state.orderingErrors += 1;
      }

      state.seenSet.add(msg.seq);
      state.receivedSeqs.push(msg.seq);
      state.receivedReceipts.push({ seq: msg.seq, recvHrNs });
      if (msg.seq > state.lastSeq) {
        state.lastSeq = msg.seq;
      }
    });

    ws.on('close', (code) => {
      state.closeCode = code;
      finish();
    });

    ws.on('error', (err) => {
      state.connectError = err.message;
      finish();
    });

    ws.on('unexpected-response', (_req, res) => {
      state.connectError = `HTTP ${res.statusCode}`;
      finish();
    });
  });
}

async function closeClients(clients) {
  await Promise.all(
    clients.map(
      (c) =>
        new Promise((resolve) => {
          if (!c.ws || c.ws.readyState === WebSocket.CLOSED) {
            resolve();
            return;
          }
          c.ws.once('close', () => resolve());
          c.ws.close();
        })
    )
  );
}

async function getCurrentMaxSeq(baseHttpUrl) {
  const res = await fetch(`${baseHttpUrl}/api/matches/${MATCH_ID}/balls?since=0`);
  const body = await res.json();
  const balls = body.balls || [];
  return balls.length > 0 ? balls[balls.length - 1].seq : 0;
}

function summarizeScenario(name, clients, expectedSeqs, commitMap, extra = {}) {
  const connectedClients = clients.filter((c) => c.connected).length;
  const connectionSuccessRate = Number(
    ((connectedClients / clients.length) * 100).toFixed(2)
  );

  let totalEventsReceived = 0;
  let totalMissing = 0;
  let totalDuplicates = 0;
  let totalOrderingErrors = 0;
  const latenciesMs = [];

  for (const client of clients) {
    totalEventsReceived += client.receivedSeqs.length;
    totalDuplicates += client.duplicateEvents;
    totalOrderingErrors += client.orderingErrors;

    for (const seq of expectedSeqs) {
      if (!client.seenSet.has(seq)) {
        totalMissing += 1;
      }
    }

    for (const receipt of client.receivedReceipts) {
      if (!expectedSeqs.includes(receipt.seq)) {
        continue;
      }
      const commitHrNs = commitMap.get(receipt.seq);
      if (commitHrNs !== undefined) {
        const diffMs = Number(receipt.recvHrNs - commitHrNs) / 1e6;
        if (diffMs >= 0) {
          latenciesMs.push(diffMs);
        }
      }
    }
  }

  return {
    scenario: name,
    attemptedClients: clients.length,
    connectedClients,
    connectionSuccessRatePct: connectionSuccessRate,
    ballsGenerated: expectedSeqs.length,
    expectedEventsTotal: clients.length * expectedSeqs.length,
    eventsReceivedTotal: totalEventsReceived,
    missingEvents: totalMissing,
    duplicateEvents: totalDuplicates,
    sequenceOrderingErrors: totalOrderingErrors,
    latencyMs: computeLatencyStats(latenciesMs),
    ...extra,
  };
}

async function waitForGeneratedBalls(baseHttpUrl, startSeq, targetNewBalls, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const currentSeq = await getCurrentMaxSeq(baseHttpUrl);
    if (currentSeq - startSeq >= targetNewBalls) {
      const seqs = [];
      for (let s = startSeq + 1; s <= currentSeq; s += 1) {
        seqs.push(s);
      }
      return seqs;
    }
    await sleep(150);
  }
  const currentSeq = await getCurrentMaxSeq(baseHttpUrl);
  const seqs = [];
  for (let s = startSeq + 1; s <= currentSeq; s += 1) {
    seqs.push(s);
  }
  return seqs;
}

async function runBroadcastScenario({
  name,
  baseHttpUrl,
  baseWsUrl,
  tokens,
  commitMap,
  serverPid,
  targetBalls = 4,
  timeoutMs = 15000,
  slowCount = 0,
  slowPauseMs = 0,
}) {
  const startSeq = await getCurrentMaxSeq(baseHttpUrl);
  const clients = await Promise.all(
    tokens.map((token, idx) =>
      createTrackedClient(
        `${baseWsUrl}/ws?matchId=${MATCH_ID}`,
        token,
        startSeq,
        idx < slowCount ? { pauseMs: slowPauseMs } : {}
      )
    )
  );

  const rssBeforeMb = readProcessRssMb(serverPid);
  const expectedSeqs = await waitForGeneratedBalls(
    baseHttpUrl,
    startSeq,
    targetBalls,
    timeoutMs
  );
  // Allow final broadcast frames + stdout logs to settle
  await sleep(300);
  const rssAfterMb = readProcessRssMb(serverPid);

  let summary;
  if (slowCount > 0) {
    const fastClients = clients.slice(slowCount);
    const slowClients = clients.slice(0, slowCount);
    summary = {
      ...summarizeScenario(name, clients, expectedSeqs, commitMap, {
        serverRssBeforeMb: rssBeforeMb,
        serverRssAfterMb: rssAfterMb,
      }),
      fastClientsLatencyMs: summarizeScenario(
        `${name} (fast)`,
        fastClients,
        expectedSeqs,
        commitMap
      ).latencyMs,
      slowClientsLatencyMs: summarizeScenario(
        `${name} (slow-paused)`,
        slowClients,
        expectedSeqs,
        commitMap
      ).latencyMs,
    };
  } else {
    summary = summarizeScenario(name, clients, expectedSeqs, commitMap, {
      serverRssBeforeMb: rssBeforeMb,
      serverRssAfterMb: rssAfterMb,
    });
  }

  await closeClients(clients);
  return summary;
}

async function runReconnectScenario({
  name,
  baseHttpUrl,
  baseWsUrl,
  tokens,
  commitMap,
  disconnectCount,
  offlineBalls = 2,
  liveBallsAfter = 2,
}) {
  const startSeq = await getCurrentMaxSeq(baseHttpUrl);
  const initialClients = await Promise.all(
    tokens.map((token) =>
      createTrackedClient(`${baseWsUrl}/ws?matchId=${MATCH_ID}`, token, startSeq)
    )
  );

  const preDisconnectSeqs = await waitForGeneratedBalls(
    baseHttpUrl,
    startSeq,
    2,
    10000
  );
  await sleep(200);

  const reconnectingSlice = initialClients.slice(0, disconnectCount);
  const steadySlice = initialClients.slice(disconnectCount);

  await closeClients(reconnectingSlice);
  const lastSeenSeqByIdx = reconnectingSlice.map((c) => c.lastSeq);
  const disconnectAtSeq = await getCurrentMaxSeq(baseHttpUrl);

  // Let offline balls accumulate in PostgreSQL
  const offlineSeqs = await waitForGeneratedBalls(
    baseHttpUrl,
    disconnectAtSeq,
    offlineBalls,
    12000
  );
  await sleep(150);

  // Reconnect all disconnected clients simultaneously with their lastSeenSeq
  const reconnectedClients = await Promise.all(
    reconnectingSlice.map((_old, idx) =>
      createTrackedClient(
        `${baseWsUrl}/ws?matchId=${MATCH_ID}`,
        tokens[idx],
        lastSeenSeqByIdx[idx]
      )
    )
  );

  const postReconnectStart = await getCurrentMaxSeq(baseHttpUrl);
  const postReconnectSeqs = await waitForGeneratedBalls(
    baseHttpUrl,
    postReconnectStart,
    liveBallsAfter,
    12000
  );
  await sleep(300);

  // Combine pre-disconnect + reconnected receipts for each reconnected client
  const combinedClients = reconnectingSlice.map((oldClient, idx) => {
    const newClient = reconnectedClients[idx];
    const seenSet = new Set([
      ...oldClient.receivedSeqs,
      ...newClient.receivedSeqs,
    ]);
    const combinedSeqs = [...oldClient.receivedSeqs, ...newClient.receivedSeqs];
    const uniqueCount = seenSet.size;
    return {
      connected: oldClient.connected && newClient.connected,
      receivedSeqs: combinedSeqs,
      receivedReceipts: [
        ...oldClient.receivedReceipts,
        ...newClient.receivedReceipts,
      ],
      duplicateEvents:
        oldClient.duplicateEvents +
        newClient.duplicateEvents +
        (combinedSeqs.length - uniqueCount),
      orderingErrors: oldClient.orderingErrors + newClient.orderingErrors,
      seenSet,
    };
  });

  const allExpectedSeqs = Array.from(
    new Set([...preDisconnectSeqs, ...offlineSeqs, ...postReconnectSeqs])
  ).sort((a, b) => a - b);
  const liveOnlySeqs = [...preDisconnectSeqs, ...postReconnectSeqs];

  const completenessSummary = summarizeScenario(
    name,
    combinedClients,
    allExpectedSeqs,
    commitMap,
    {
      steadyClientsCount: steadySlice.length,
      reconnectedClientsCount: reconnectedClients.length,
      replayedOfflineBalls: offlineSeqs.length,
    }
  );
  const liveLatencyOnly = summarizeScenario(
    `${name} (live-only)`,
    combinedClients,
    liveOnlySeqs,
    commitMap
  ).latencyMs;

  const summary = {
    ...completenessSummary,
    latencyMs: liveLatencyOnly,
  };

  await closeClients([...steadySlice, ...reconnectedClients]);
  return summary;
}

async function main() {
  if (!env.databaseUrl) {
    throw new Error('DATABASE_URL must be configured');
  }

  console.log('[LoadTest] Starting real Krikbuzz Live backend (SIMULATOR_INTERVAL_MS=3000)...');
  const backend = await startRealBackendProcess({ intervalMs: 3000 });
  let createdEmails = [];

  try {
    const { tokens, emails } = await createLoadTestUsers(
      backend.baseHttpUrl,
      50
    );
    createdEmails = emails;
    console.log(`[LoadTest] Created ${tokens.length} authenticated FAN users.`);

    const results = [];

    console.log('[LoadTest] Running Scenario 1: 10 concurrent clients...');
    results.push(
      await runBroadcastScenario({
        name: '10 Concurrent Clients (3000ms simulator)',
        baseHttpUrl: backend.baseHttpUrl,
        baseWsUrl: backend.baseWsUrl,
        tokens: tokens.slice(0, 10),
        commitMap: backend.commitMap,
        serverPid: backend.child.pid,
        targetBalls: 3,
        timeoutMs: 12000,
      })
    );

    console.log('[LoadTest] Running Scenario 2: 25 concurrent clients...');
    results.push(
      await runBroadcastScenario({
        name: '25 Concurrent Clients (3000ms simulator)',
        baseHttpUrl: backend.baseHttpUrl,
        baseWsUrl: backend.baseWsUrl,
        tokens: tokens.slice(0, 25),
        commitMap: backend.commitMap,
        serverPid: backend.child.pid,
        targetBalls: 3,
        timeoutMs: 12000,
      })
    );

    console.log('[LoadTest] Running Scenario 3: 50 concurrent clients...');
    results.push(
      await runBroadcastScenario({
        name: '50 Concurrent Clients (3000ms simulator)',
        baseHttpUrl: backend.baseHttpUrl,
        baseWsUrl: backend.baseWsUrl,
        tokens,
        commitMap: backend.commitMap,
        serverPid: backend.child.pid,
        targetBalls: 4,
        timeoutMs: 16000,
      })
    );

    console.log('[LoadTest] Running Scenario 4: 50 simultaneous reconnects...');
    results.push(
      await runReconnectScenario({
        name: '50 Simultaneous Reconnects + Replay',
        baseHttpUrl: backend.baseHttpUrl,
        baseWsUrl: backend.baseWsUrl,
        tokens,
        commitMap: backend.commitMap,
        disconnectCount: 50,
        offlineBalls: 2,
        liveBallsAfter: 2,
      })
    );

    console.log('[LoadTest] Running Scenario 5: Individual client disconnect & reconnect (10 of 25)...');
    results.push(
      await runReconnectScenario({
        name: 'Partial Disconnect & Reconnect (10 of 25)',
        baseHttpUrl: backend.baseHttpUrl,
        baseWsUrl: backend.baseWsUrl,
        tokens: tokens.slice(0, 25),
        commitMap: backend.commitMap,
        disconnectCount: 10,
        offlineBalls: 2,
        liveBallsAfter: 2,
      })
    );

    console.log('[LoadTest] Running Scenario 6: Slow network simulation (5 paused + 15 fast clients)...');
    results.push(
      await runBroadcastScenario({
        name: 'Slow Network Simulation (5 TCP-paused + 15 fast)',
        baseHttpUrl: backend.baseHttpUrl,
        baseWsUrl: backend.baseWsUrl,
        tokens: tokens.slice(0, 20),
        commitMap: backend.commitMap,
        serverPid: backend.child.pid,
        targetBalls: 3,
        timeoutMs: 13000,
        slowCount: 5,
        slowPauseMs: 4000,
      })
    );

    console.log('[LoadTest] Running Scenario 7: Graceful server shutdown with 50 connected clients...');
    const startSeqShutdown = await getCurrentMaxSeq(backend.baseHttpUrl);
    const shutdownClients = await Promise.all(
      tokens.map((token) =>
        createTrackedClient(
          `${backend.baseWsUrl}/ws?matchId=${MATCH_ID}`,
          token,
          startSeqShutdown
        )
      )
    );
    const rssBeforeShutdownMb = readProcessRssMb(backend.child.pid);
    const shutdownStart = Date.now();
    const exitInfo = await stopBackendProcess(backend.child);
    await sleep(100);
    const shutdownDurationMs = Date.now() - shutdownStart;
    const clean1001Count = shutdownClients.filter(
      (c) => c.closeCode === 1001
    ).length;

    const shutdownResult = {
      scenario: 'Graceful Server Shutdown (50 connected clients)',
      connectedBeforeShutdown: shutdownClients.filter((c) => c.connected)
        .length,
      clientsClosedWith1001: clean1001Count,
      serverExitCode: exitInfo.exitCode,
      shutdownDurationMs,
      serverRssAt50ClientsMb: rssBeforeShutdownMb,
    };

    console.log('\n=== LOAD TEST REPORT JSON ===');
    console.log(JSON.stringify({ results, shutdownResult }, null, 2));
  } finally {
    await stopBackendProcess(backend.child);
    const prisma = getPrismaClient();
    if (prisma && createdEmails.length > 0) {
      await prisma.user.deleteMany({
        where: { email: { in: createdEmails } },
      });
    }
    await disconnectDatabase();
  }
}

main().catch((err) => {
  console.error('[LoadTest] Fatal error:', err);
  process.exit(1);
});
