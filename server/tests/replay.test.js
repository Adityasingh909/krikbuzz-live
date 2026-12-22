const { after, before, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { WebSocket } = require('ws');

const app = require('../src/app');
const env = require('../src/config/env');
const { getPrismaClient, disconnectDatabase } = require('../src/config/prisma');
const { recordDelivery } = require('../src/services/scoringService');
const {
  WS_AUTH_PROTOCOL,
  WebSocketHub,
} = require('../src/websocket/wsHub');

const runId = `replay-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
const fanEmail = `replay-fan-${runId}@krikbuzz.test`;
const password = 'ReplayPassword123';
const createdMatchIds = [];

let prisma;
let fanToken;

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
      title: `Replay Test Match ${suffix}`,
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

async function seedDeliveries(matchId, count) {
  const balls = [];
  for (let i = 1; i <= count; i += 1) {
    const res = await recordDelivery(matchId, { batterRuns: i % 2 === 0 ? 4 : 1 });
    balls.push(res.ball);
  }
  return balls;
}

async function startHubServer(hubOptions = {}) {
  const server = http.createServer(app);
  const hub = new WebSocketHub({
    heartbeatIntervalMs: 30000,
    replayBatchSize: 2,
    logger: silentLogger,
    ...hubOptions,
  });
  hub.attach(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    server,
    hub,
    wsUrl: `ws://127.0.0.1:${port}`,
    httpUrl: `http://127.0.0.1:${port}`,
    closeAll: async () => {
      await hub.close();
      if (server.listening) {
        await new Promise((resolve) => server.close(resolve));
      }
    },
  };
}

function openListeningClient(url, token) {
  return new Promise((resolve, reject) => {
    const messages = [];
    const ws = new WebSocket(url, [WS_AUTH_PROTOCOL, token]);

    ws.on('message', (raw) => {
      messages.push(JSON.parse(raw.toString()));
    });

    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', reject);
    ws.once('unexpected-response', (_req, res) => {
      const err = new Error(`Unexpected HTTP ${res.statusCode}`);
      err.statusCode = res.statusCode;
      reject(err);
    });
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

async function waitForCount(arr, expectedCount, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (arr.length < expectedCount && Date.now() < deadline) {
    await sleep(20);
  }
}

before(async () => {
  prisma = getPrismaClient();
  assert.ok(prisma, 'Prisma client must be initialized');
  assert.ok(env.jwtSecret, 'JWT_SECRET must be set');

  const srv = await startHubServer();
  const signup = await fetch(`${srv.httpUrl}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Replay Fan',
      email: fanEmail,
      password,
    }),
  }).then((r) => r.json());
  fanToken = signup.token;
  await srv.closeAll();
});

after(async () => {
  if (prisma) {
    if (createdMatchIds.length > 0) {
      await prisma.match.deleteMany({
        where: { id: { in: createdMatchIds } },
      });
    }
    await prisma.user.deleteMany({
      where: { email: fanEmail },
    });
  }
  await disconnectDatabase();
});

describe('WebSocket Reconnection, Replay & Handoff Guarantees', () => {
  it('1 & 2. Replays balls 21-24 when reconnecting from since=20, then delivers live ball 25', async () => {
    const matchId = await createTempMatch('seq20-25');
    await seedDeliveries(matchId, 24);

    const { hub, wsUrl, closeAll } = await startHubServer({
      replayBatchSize: 2,
    });

    const { ws, messages } = await openListeningClient(
      `${wsUrl}/ws?matchId=${matchId}&since=20`,
      fanToken
    );

    await waitForCount(messages, 4);
    assert.deepEqual(
      messages.map((m) => m.seq),
      [21, 22, 23, 24]
    );

    // Record live ball 25 and broadcast
    const ball25 = await recordDelivery(matchId, { batterRuns: 6 });
    hub.broadcastBall(ball25.ball);

    await waitForCount(messages, 5);
    assert.deepEqual(
      messages.map((m) => m.seq),
      [21, 22, 23, 24, 25]
    );
    assert.equal(messages[4].totalRuns, 6);

    await closeWs(ws);
    await closeAll();
  });

  it('3. Race-condition test: ball generated DURING replay/live handoff is buffered, ordered, and never lost or duplicated', async () => {
    const matchId = await createTempMatch('handoff-race');
    await seedDeliveries(matchId, 24);

    let raceTriggered = false;
    let srvRef;

    srvRef = await startHubServer({
      replayBatchSize: 2,
      onAfterHighWaterMark: async ({ highWaterMark }) => {
        if (!raceTriggered) {
          raceTriggered = true;
          assert.equal(highWaterMark, 24);
          // Generate and broadcast ball 25 right after high-water mark is captured,
          // while the socket is still in buffering/replay mode!
          const liveDuringReplay = await recordDelivery(matchId, {
            batterRuns: 6,
          });
          assert.equal(liveDuringReplay.ball.seq, 25);
          srvRef.hub.broadcastBall(liveDuringReplay.ball);
        }
      },
    });

    const { ws, messages } = await openListeningClient(
      `${srvRef.wsUrl}/ws?matchId=${matchId}&since=20`,
      fanToken
    );

    await waitForCount(messages, 5);
    assert.deepEqual(
      messages.map((m) => m.seq),
      [21, 22, 23, 24, 25]
    );

    // Record live ball 26 after handoff completes -> must arrive in order
    const ball26 = await recordDelivery(matchId, { batterRuns: 2 });
    srvRef.hub.broadcastBall(ball26.ball);

    await waitForCount(messages, 6);
    assert.deepEqual(
      messages.map((m) => m.seq),
      [21, 22, 23, 24, 25, 26]
    );

    await closeWs(ws);
    await srvRef.closeAll();
  });

  it('4 & 5. Ignores duplicate broadcasts and handles out-of-order buffered events cleanly', async () => {
    const matchId = await createTempMatch('dup-ooo');
    const seeded = await seedDeliveries(matchId, 5);

    const { hub, wsUrl, closeAll } = await startHubServer({
      replayBatchSize: 2,
    });

    const { ws, messages } = await openListeningClient(
      `${wsUrl}/ws?matchId=${matchId}&since=2`,
      fanToken
    );
    await waitForCount(messages, 3);
    assert.deepEqual(
      messages.map((m) => m.seq),
      [3, 4, 5]
    );

    // Duplicate broadcasts of seq 5 must be suppressed
    assert.equal(hub.broadcastBall(seeded[4]), 0);
    assert.equal(hub.broadcastBall(seeded[3]), 0);

    await sleep(40);
    assert.deepEqual(
      messages.map((m) => m.seq),
      [3, 4, 5]
    );

    // Empty replay when since == highWaterMark
    const { ws: wsEmpty, messages: emptyMessages } = await openListeningClient(
      `${wsUrl}/ws?matchId=${matchId}&since=5`,
      fanToken
    );
    await sleep(40);
    assert.deepEqual(emptyMessages, []);

    await Promise.all([closeWs(ws), closeWs(wsEmpty)]);
    await closeAll();
  });

  it('6. Client disconnects cleanly during paginated replay without errors or leaked references', async () => {
    const matchId = await createTempMatch('disconnect-replay');
    await seedDeliveries(matchId, 12);

    let srvRef;
    srvRef = await startHubServer({
      replayBatchSize: 2,
      onAfterHighWaterMark: async ({ ws }) => {
        ws.terminate();
      },
    });

    const { ws } = await openListeningClient(
      `${srvRef.wsUrl}/ws?matchId=${matchId}&since=0`,
      fanToken
    );

    await new Promise((resolve) => {
      if (ws.readyState === WebSocket.CLOSED) resolve();
      else ws.once('close', resolve);
    });
    await sleep(30);

    assert.equal(srvRef.hub.getMatchClientCount(matchId), 0);
    await srvRef.closeAll();
  });

  it('7. Server restarts while offline balls accumulate, and reconnecting client recovers seamlessly', async () => {
    const matchId = await createTempMatch('server-restart');
    const b1_3 = await seedDeliveries(matchId, 3);

    // Server instance #1 sends balls 1..3
    const srv1 = await startHubServer();
    const client1 = await openListeningClient(
      `${srv1.wsUrl}/ws?matchId=${matchId}&since=0`,
      fanToken
    );
    await waitForCount(client1.messages, 3);
    const lastProcessedSeq =
      client1.messages[client1.messages.length - 1].seq;
    assert.equal(lastProcessedSeq, 3);

    // Server #1 shuts down (simulating restart)
    const closedPromise = new Promise((resolve) =>
      client1.ws.once('close', resolve)
    );
    await srv1.closeAll();
    await closedPromise;

    // Balls 4..6 are persisted while server/client are disconnected
    await recordDelivery(matchId, { batterRuns: 1 });
    await recordDelivery(matchId, { extraType: 'WIDE' });
    await recordDelivery(matchId, { batterRuns: 4 });

    // Server instance #2 starts against the same PostgreSQL DB
    const srv2 = await startHubServer({ replayBatchSize: 2 });
    const client2 = await openListeningClient(
      `${srv2.wsUrl}/ws?matchId=${matchId}&since=${lastProcessedSeq}`,
      fanToken
    );

    await waitForCount(client2.messages, 3);
    assert.deepEqual(
      client2.messages.map((m) => m.seq),
      [4, 5, 6]
    );

    // Live ball 7 after recovery
    const ball7 = await recordDelivery(matchId, { batterRuns: 6 });
    srv2.hub.broadcastBall(ball7.ball);

    await waitForCount(client2.messages, 4);
    assert.deepEqual(
      [...client1.messages, ...client2.messages].map((m) => m.seq),
      [1, 2, 3, 4, 5, 6, 7]
    );

    await closeWs(client2.ws);
    await srv2.closeAll();
  });

  it('8 & 9. Multiple clients reconnect simultaneously from different seqs and repeated reconnects do not duplicate subscriptions', async () => {
    const matchId = await createTempMatch('multi-reconnect');
    await seedDeliveries(matchId, 10);

    const { hub, wsUrl, closeAll } = await startHubServer({
      replayBatchSize: 3,
    });

    const [cA, cB, cC, cD] = await Promise.all([
      openListeningClient(`${wsUrl}/ws?matchId=${matchId}&since=5`, fanToken),
      openListeningClient(`${wsUrl}/ws?matchId=${matchId}&since=8`, fanToken),
      openListeningClient(`${wsUrl}/ws?matchId=${matchId}&since=9`, fanToken),
      openListeningClient(`${wsUrl}/ws?matchId=${matchId}&since=10`, fanToken),
    ]);

    await Promise.all([
      waitForCount(cA.messages, 5),
      waitForCount(cB.messages, 2),
      waitForCount(cC.messages, 1),
    ]);

    assert.deepEqual(
      cA.messages.map((m) => m.seq),
      [6, 7, 8, 9, 10]
    );
    assert.deepEqual(
      cB.messages.map((m) => m.seq),
      [9, 10]
    );
    assert.deepEqual(
      cC.messages.map((m) => m.seq),
      [10]
    );
    assert.deepEqual(cD.messages, []);

    assert.equal(hub.getMatchClientCount(matchId), 4);

    // Rapid disconnect/reconnect sequence does not accumulate duplicate subscriptions
    await closeWs(cD.ws);
    const cD2 = await openListeningClient(
      `${wsUrl}/ws?matchId=${matchId}&since=10`,
      fanToken
    );
    await closeWs(cD2.ws);
    const cD3 = await openListeningClient(
      `${wsUrl}/ws?matchId=${matchId}&since=10`,
      fanToken
    );
    await sleep(30);
    assert.equal(hub.getMatchClientCount(matchId), 4);

    // Broadcast ball 11 -> all 4 active clients receive seq 11 once
    const ball11 = await recordDelivery(matchId, { batterRuns: 4 });
    hub.broadcastBall(ball11.ball);

    await Promise.all([
      waitForCount(cA.messages, 6),
      waitForCount(cB.messages, 3),
      waitForCount(cC.messages, 2),
      waitForCount(cD3.messages, 1),
    ]);

    assert.equal(cA.messages[cA.messages.length - 1].seq, 11);
    assert.equal(cB.messages[cB.messages.length - 1].seq, 11);
    assert.equal(cC.messages[cC.messages.length - 1].seq, 11);
    assert.deepEqual(
      cD3.messages.map((m) => m.seq),
      [11]
    );

    await Promise.all([
      closeWs(cA.ws),
      closeWs(cB.ws),
      closeWs(cC.ws),
      closeWs(cD3.ws),
    ]);
    await closeAll();
  });

  it('Handles replay failure gracefully (closes client with 1011 for safe reconnect)', async () => {
    const matchId = await createTempMatch('replay-db-err');
    await seedDeliveries(matchId, 3);

    const srv = await startHubServer({
      onAfterHighWaterMark: async () => {
        throw new Error('Simulated temporary PostgreSQL outage');
      },
    });

    const { ws } = await openListeningClient(
      `${srv.wsUrl}/ws?matchId=${matchId}&since=0`,
      fanToken
    );

    const closeCode = await new Promise((resolve) => {
      ws.once('close', (code) => resolve(code));
    });
    assert.equal(closeCode, 1011);
    await sleep(20);
    assert.equal(srv.hub.getMatchClientCount(matchId), 0);

    await srv.closeAll();
  });
});
