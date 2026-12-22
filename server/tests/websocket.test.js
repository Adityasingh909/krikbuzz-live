const { after, before, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { performance } = require('node:perf_hooks');
const jwt = require('jsonwebtoken');
const { WebSocket } = require('ws');

const app = require('../src/app');
const env = require('../src/config/env');
const { getPrismaClient, disconnectDatabase } = require('../src/config/prisma');
const { MatchSimulatorManager } = require('../src/simulator/matchSimulator');
const {
  WS_AUTH_PROTOCOL,
  WebSocketHub,
} = require('../src/websocket/wsHub');

const runId = `ws-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
const fan1Email = `ws-fan1-${runId}@krikbuzz.test`;
const fan2Email = `ws-fan2-${runId}@krikbuzz.test`;
const password = 'WsPassword123';
const createdMatchIds = [];

let prisma;
let server;
let baseHttpUrl;
let baseWsUrl;
let hub;
let fan1Token;
let fan2Token;
let fan1Id;

const silentLogger = {
  log: () => {},
  warn: () => {},
  error: () => {},
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function createTempMatch(suffix) {
  const id = `${runId}-${suffix}`;
  createdMatchIds.push(id);

  await prisma.match.create({
    data: {
      id,
      title: `WebSocket Test Match ${suffix}`,
      status: 'LIVE',
      currentInnings: 1,
      state: {
        create: {
          innings: 1,
          totalRuns: 0,
          wickets: 0,
          legalBalls: 0,
          runRate: 0,
        },
      },
      innings: {
        create: {
          inningsNumber: 1,
          battingTeam: 'India',
          bowlingTeam: 'Australia',
          status: 'IN_PROGRESS',
        },
      },
    },
  });

  return id;
}

function connectWs(url, protocolsOrOptions, maybeOptions) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, protocolsOrOptions, maybeOptions);
    let settled = false;

    const cleanup = () => {
      ws.off('open', onOpen);
      ws.off('error', onError);
      ws.off('unexpected-response', onUnexpected);
    };

    const onOpen = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(ws);
    };

    const onUnexpected = (_req, res) => {
      if (settled) return;
      settled = true;
      cleanup();
      let body = '';
      res.on('data', (chunk) => {
        body += chunk.toString();
      });
      res.on('end', () => {
        const err = new Error(`Unexpected HTTP ${res.statusCode}`);
        err.statusCode = res.statusCode;
        err.body = body;
        reject(err);
      });
    };

    const onError = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    ws.on('open', onOpen);
    ws.on('unexpected-response', onUnexpected);
    ws.on('error', onError);
  });
}

function nextJsonMessage(ws, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMessage);
      reject(new Error('Timed out waiting for WebSocket message'));
    }, timeoutMs);

    const onMessage = (data) => {
      clearTimeout(timer);
      ws.off('message', onMessage);
      resolve({
        receivedAt: performance.now(),
        payload: JSON.parse(data.toString()),
      });
    };

    ws.on('message', onMessage);
  });
}

function closeWs(ws) {
  return new Promise((resolve) => {
    if (!ws || ws.readyState === WebSocket.CLOSED) {
      resolve();
      return;
    }
    ws.once('close', () => resolve());
    ws.close();
  });
}

before(async () => {
  prisma = getPrismaClient();
  assert.ok(prisma, 'Prisma client must be initialized');
  assert.ok(env.jwtSecret, 'JWT_SECRET must be set');

  server = http.createServer(app);
  hub = new WebSocketHub({
    heartbeatIntervalMs: 30000,
    maxConnections: 50,
    maxConnectionsPerMatch: 10,
    logger: silentLogger,
  });
  hub.attach(server);

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  baseHttpUrl = `http://127.0.0.1:${port}`;
  baseWsUrl = `ws://127.0.0.1:${port}`;

  const signup1 = await fetch(`${baseHttpUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'WS Fan One',
      email: fan1Email,
      password,
    }),
  }).then((r) => r.json());
  fan1Token = signup1.token;
  fan1Id = signup1.user.id;

  const signup2 = await fetch(`${baseHttpUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'WS Fan Two',
      email: fan2Email,
      password,
    }),
  }).then((r) => r.json());
  fan2Token = signup2.token;
});

after(async () => {
  if (hub) {
    await hub.close();
  }
  if (server && server.listening) {
    await new Promise((resolve) => server.close(resolve));
  }
  if (prisma) {
    if (createdMatchIds.length > 0) {
      await prisma.match.deleteMany({
        where: { id: { in: createdMatchIds } },
      });
    }
    await prisma.user.deleteMany({
      where: { email: { in: [fan1Email, fan2Email] } },
    });
  }
  await disconnectDatabase();
});

describe('WebSocket Handshake, Auth & Validation', () => {
  it('1. Connects via Bearer header and browser subprotocol on /ws?matchId=...&since=0', async () => {
    const matchId = await createTempMatch('connect');

    const wsHeader = await connectWs(
      `${baseWsUrl}/ws?matchId=${matchId}&since=0`,
      { headers: { Authorization: `Bearer ${fan1Token}` } }
    );
    assert.equal(wsHeader.readyState, WebSocket.OPEN);

    const wsSubprotocol = await connectWs(
      `${baseWsUrl}/ws?matchId=${matchId}&since=0`,
      [WS_AUTH_PROTOCOL, fan2Token]
    );
    assert.equal(wsSubprotocol.readyState, WebSocket.OPEN);
    assert.equal(wsSubprotocol.protocol, WS_AUTH_PROTOCOL);
    assert.equal(hub.getMatchClientCount(matchId), 2);

    await Promise.all([closeWs(wsHeader), closeWs(wsSubprotocol)]);
    await sleep(20);
    assert.equal(hub.getMatchClientCount(matchId), 0);
  });

  it('2. Rejects invalid match ID, missing match ID, nonexistent match, wrong path, and invalid since', async () => {
    const validMatchId = await createTempMatch('validation');

    await assert.rejects(
      () =>
        connectWs(`${baseWsUrl}/ws?matchId=bad$id&since=0`, {
          headers: { Authorization: `Bearer ${fan1Token}` },
        }),
      (err) => {
        assert.equal(err.statusCode, 400);
        return true;
      }
    );

    await assert.rejects(
      () =>
        connectWs(`${baseWsUrl}/ws?since=0`, {
          headers: { Authorization: `Bearer ${fan1Token}` },
        }),
      (err) => {
        assert.equal(err.statusCode, 400);
        return true;
      }
    );

    await assert.rejects(
      () =>
        connectWs(`${baseWsUrl}/ws?matchId=missing-match-999&since=0`, {
          headers: { Authorization: `Bearer ${fan1Token}` },
        }),
      (err) => {
        assert.equal(err.statusCode, 404);
        return true;
      }
    );

    await assert.rejects(
      () =>
        connectWs(`${baseWsUrl}/ws?matchId=${validMatchId}&since=-5`, {
          headers: { Authorization: `Bearer ${fan1Token}` },
        }),
      (err) => {
        assert.equal(err.statusCode, 400);
        return true;
      }
    );

    await assert.rejects(
      () =>
        connectWs(`${baseWsUrl}/other?matchId=${validMatchId}&since=0`, {
          headers: { Authorization: `Bearer ${fan1Token}` },
        }),
      (err) => {
        assert.equal(err.statusCode, 404);
        return true;
      }
    );
  });

  it('3. Rejects missing, invalid, wrong-secret, and expired JWT handshakes with 401', async () => {
    const matchId = await createTempMatch('auth-reject');

    await assert.rejects(
      () => connectWs(`${baseWsUrl}/ws?matchId=${matchId}&since=0`),
      (err) => {
        assert.equal(err.statusCode, 401);
        return true;
      }
    );

    await assert.rejects(
      () =>
        connectWs(`${baseWsUrl}/ws?matchId=${matchId}&since=0`, [
          WS_AUTH_PROTOCOL,
          'not-a-jwt',
        ]),
      (err) => {
        assert.equal(err.statusCode, 401);
        return true;
      }
    );

    const wrongSecretToken = jwt.sign(
      { sub: fan1Id, role: 'FAN' },
      'wrong-secret',
      { expiresIn: '1h' }
    );
    await assert.rejects(
      () =>
        connectWs(`${baseWsUrl}/ws?matchId=${matchId}&since=0`, {
          headers: { Authorization: `Bearer ${wrongSecretToken}` },
        }),
      (err) => {
        assert.equal(err.statusCode, 401);
        return true;
      }
    );

    const expiredToken = jwt.sign(
      { sub: fan1Id, role: 'FAN' },
      env.jwtSecret,
      { expiresIn: -10 }
    );
    await assert.rejects(
      () =>
        connectWs(`${baseWsUrl}/ws?matchId=${matchId}&since=0`, {
          headers: { Authorization: `Bearer ${expiredToken}` },
        }),
      (err) => {
        assert.equal(err.statusCode, 401);
        return true;
      }
    );
  });
});

describe('WebSocket Broadcasting, Latency, Cleanup & Shutdown', () => {
  it('4, 5 & 6. Broadcasts committed simulator deliveries in order to two clients, avoids duplicates, and measures latency', async () => {
    const matchId = await createTempMatch('broadcast');

    const client1 = await connectWs(
      `${baseWsUrl}/ws?matchId=${matchId}&since=0`,
      [WS_AUTH_PROTOCOL, fan1Token]
    );
    const client2 = await connectWs(
      `${baseWsUrl}/ws?matchId=${matchId}&since=0`,
      { headers: { Authorization: `Bearer ${fan2Token}` } }
    );

    assert.equal(hub.getMatchClientCount(matchId), 2);

    const latenciesMs = [];
    let sentTime = 0;

    const simulator = new MatchSimulatorManager({
      defaultIntervalMs: 120,
      logger: silentLogger,
      deliveryGenerator: () => ({ batterRuns: 4 }),
      onBallRecorded: (ball) => {
        sentTime = performance.now();
        hub.broadcastBall(ball);
      },
    });

    const received1 = [];
    const received2 = [];

    client1.on('message', (raw) => {
      latenciesMs.push(Number((performance.now() - sentTime).toFixed(3)));
      received1.push(JSON.parse(raw.toString()));
    });
    client2.on('message', (raw) => {
      received2.push(JSON.parse(raw.toString()));
    });

    await simulator.startSimulator(matchId, {
      intervalMs: 120,
      initialDelayMs: 0,
      autoRestartOnComplete: false,
    });

    for (let i = 0; i < 40; i += 1) {
      if (received1.length >= 3 && received2.length >= 3) {
        break;
      }
      await sleep(30);
    }

    await simulator.stopSimulator(matchId);

    assert.ok(received1.length >= 3);
    assert.ok(received2.length >= 3);

    // Both clients received identical events for seq 1, 2, 3
    for (let i = 0; i < 3; i += 1) {
      assert.deepEqual(received1[i], received2[i]);
      assert.equal(received1[i].type, 'ball');
      assert.equal(received1[i].seq, i + 1);
      assert.equal(received1[i].matchId, matchId);
      assert.equal(received1[i].innings, 1);
      assert.equal(received1[i].batterRuns, 4);
      assert.equal(received1[i].extras, 0);
      assert.equal(received1[i].totalRuns, 4);
      assert.equal(received1[i].legal, true);
      assert.equal(received1[i].wicket, false);
    }

    // Duplicate broadcast for the same seq is suppressed
    const duplicateSent = hub.broadcastBall(received1[received1.length - 1]);
    assert.equal(duplicateSent, 0);

    // Client connecting with ?since=10 ignores events <= 10, while receiving seq=11
    const clientSince = await connectWs(
      `${baseWsUrl}/ws?matchId=${matchId}&since=10`,
      { headers: { Authorization: `Bearer ${fan1Token}` } }
    );
    const clientSinceReceived = [];
    clientSince.on('message', (raw) => {
      clientSinceReceived.push(JSON.parse(raw.toString()));
    });

    const sentFor10 = hub.broadcastBall({
      ...received1[0],
      seq: 10,
    });
    assert.equal(sentFor10, 2); // Only client1 & client2 (lastSentSeq=3) receive seq 10

    const sentFor11 = hub.broadcastBall({
      ...received1[0],
      seq: 11,
    });
    assert.equal(sentFor11, 3); // client1, client2, and clientSince all receive seq 11

    await sleep(30);
    assert.deepEqual(
      clientSinceReceived.map((m) => m.seq),
      [11]
    );

    const avgLatency =
      latenciesMs.reduce((sum, v) => sum + v, 0) / latenciesMs.length;
    console.log(
      `[WS Latency Test] deliveries=${latenciesMs.length}, min=${Math.min(
        ...latenciesMs
      )}ms, avg=${avgLatency.toFixed(3)}ms, max=${Math.max(...latenciesMs)}ms`
    );
    assert.ok(avgLatency < 50, `Expected low local broadcast latency, got ${avgLatency}ms`);

    await Promise.all([
      closeWs(client1),
      closeWs(client2),
      closeWs(clientSince),
    ]);
  });

  it('7. Cleans up disconnected clients, terminates stale sockets on missed heartbeat, and enforces connection limits', async () => {
    const matchId = await createTempMatch('cleanup');
    const localServer = http.createServer(app);
    const localHub = new WebSocketHub({
      heartbeatIntervalMs: 60,
      maxConnections: 2,
      maxConnectionsPerMatch: 2,
      logger: silentLogger,
    });
    localHub.attach(localServer);
    await new Promise((resolve) => localServer.listen(0, '127.0.0.1', resolve));
    const localWsUrl = `ws://127.0.0.1:${localServer.address().port}`;

    const ws1 = await connectWs(
      `${localWsUrl}/ws?matchId=${matchId}&since=0`,
      { headers: { Authorization: `Bearer ${fan1Token}` } }
    );
    // Disable autoPong to simulate a dead/unresponsive network peer
    const staleWs = new WebSocket(
      `${localWsUrl}/ws?matchId=${matchId}&since=0`,
      {
        headers: { Authorization: `Bearer ${fan2Token}` },
        autoPong: false,
      }
    );
    await new Promise((resolve, reject) => {
      staleWs.once('open', resolve);
      staleWs.once('error', reject);
    });

    assert.equal(localHub.getMatchClientCount(matchId), 2);

    // 3rd client hits per-match / total connection limit (429)
    await assert.rejects(
      () =>
        connectWs(`${localWsUrl}/ws?matchId=${matchId}&since=0`, {
          headers: { Authorization: `Bearer ${fan1Token}` },
        }),
      (err) => {
        assert.equal(err.statusCode, 429);
        return true;
      }
    );

    // Disconnect ws1 manually -> count drops to 1
    await closeWs(ws1);
    await sleep(20);
    assert.equal(localHub.getMatchClientCount(matchId), 1);

    // Wait for 2 heartbeat cycles -> staleWs does not pong and gets terminated
    await new Promise((resolve) => {
      if (staleWs.readyState === WebSocket.CLOSED) {
        resolve();
      } else {
        staleWs.once('close', resolve);
      }
    });
    await sleep(20);
    assert.equal(localHub.getMatchClientCount(matchId), 0);

    await localHub.close();
    await new Promise((resolve) => localServer.close(resolve));
  });

  it('8. Server shutdown closes open WebSocket clients cleanly with code 1001', async () => {
    const matchId = await createTempMatch('shutdown');
    const localServer = http.createServer(app);
    const localHub = new WebSocketHub({
      heartbeatIntervalMs: 30000,
      logger: silentLogger,
    });
    localHub.attach(localServer);
    await new Promise((resolve) => localServer.listen(0, '127.0.0.1', resolve));
    const localWsUrl = `ws://127.0.0.1:${localServer.address().port}`;

    const ws = await connectWs(
      `${localWsUrl}/ws?matchId=${matchId}&since=0`,
      { headers: { Authorization: `Bearer ${fan1Token}` } }
    );

    const closedPromise = new Promise((resolve) => {
      ws.once('close', (code) => resolve(code));
    });

    await localHub.close();
    await new Promise((resolve) => localServer.close(resolve));

    const closeCode = await closedPromise;
    assert.equal(closeCode, 1001);
    assert.equal(localHub.getTotalClientCount(), 0);
  });

  it('Broadcasts only committed DB transactions (no broadcast if DB write fails)', async () => {
    const matchId = await createTempMatch('committed-only');
    const client = await connectWs(
      `${baseWsUrl}/ws?matchId=${matchId}&since=0`,
      { headers: { Authorization: `Bearer ${fan1Token}` } }
    );

    let receivedCount = 0;
    client.on('message', () => {
      receivedCount += 1;
    });

    const failingSimulator = new MatchSimulatorManager({
      defaultIntervalMs: 60,
      logger: silentLogger,
      recordDelivery: async () => {
        throw new Error('DB commit rolled back');
      },
      onBallRecorded: (ball) => hub.broadcastBall(ball),
    });

    await failingSimulator.startSimulator(matchId, {
      intervalMs: 60,
      initialDelayMs: 0,
    });
    await sleep(150);
    await failingSimulator.stopSimulator(matchId);

    assert.equal(receivedCount, 0);
    await closeWs(client);
  });
});
