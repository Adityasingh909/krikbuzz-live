const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const bcrypt = require('bcryptjs');
const { WebSocket } = require('ws');

const env = require('../src/config/env');
const app = require('../src/app');
const { getPrismaClient, disconnectDatabase } = require('../src/config/prisma');
const { signAuthToken } = require('../src/utils/jwt');
const { recordDelivery, applyDeliveryInTransaction } = require('../src/services/scoringService');
const { MatchSimulatorManager } = require('../src/simulator/matchSimulator');
const { WebSocketHub, WS_AUTH_PROTOCOL } = require('../src/websocket/wsHub');
const {
  COMMENTARY_SYSTEM_INSTRUCTION,
  buildBallCommentaryInput,
  validateCommentaryOutput,
  createCommentaryService,
} = require('../src/ai/commentaryService');
const {
  CommentaryWorkerManager,
  enqueueCommentaryJob,
} = require('../src/ai/commentaryWorker');

const runId = `comm-${Date.now()}`;
let prisma;
const createdMatchIds = [];
const createdUserIds = [];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function createTempUser({ name, suffix }) {
  const passwordHash = await bcrypt.hash('CommPass123!', 4);
  const user = await prisma.user.create({
    data: {
      name,
      email: `${runId}-${suffix}@krikbuzz.test`,
      passwordHash,
      role: 'FAN',
    },
  });
  createdUserIds.push(user.id);
  const token = signAuthToken(user);
  return { user, token };
}

async function createTempMatch(suffix) {
  const id = `${runId}-${suffix}`;
  createdMatchIds.push(id);
  return prisma.match.create({
    data: {
      id,
      title: `Commentary Test Match (${suffix})`,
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
}

before(async () => {
  assert.ok(env.databaseUrl, 'DATABASE_URL must be configured');
  assert.ok(env.jwtSecret, 'JWT_SECRET must be configured');
  prisma = getPrismaClient();
});

after(async () => {
  if (prisma && createdMatchIds.length > 0) {
    await prisma.match.deleteMany({ where: { id: { in: createdMatchIds } } });
  }
  if (prisma && createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  await disconnectDatabase();
});

describe('AI Commentary Input Sanitization & Output Validation (Unit)', () => {
  it('Extracts strictly permitted delivery fields without inventing players or match context', () => {
    const ballRow = {
      id: 'b-1',
      matchId: 'demo',
      seq: 25,
      innings: 1,
      overNumber: 4,
      delivery: 3,
      batterRuns: 4,
      extras: 0,
      extraType: null,
      totalRuns: 4,
      legal: true,
      wicket: false,
      wicketType: null,
      createdAt: new Date(),
    };

    assert.deepEqual(buildBallCommentaryInput(ballRow), {
      innings: 1,
      overNumber: 4,
      delivery: 3,
      batterRuns: 4,
      extras: 0,
      extraType: null,
      totalRuns: 4,
      legal: true,
      wicket: false,
    });
    assert.match(COMMENTARY_SYSTEM_INSTRUCTION, /never invent player names/i);
  });

  it('Validates single-line structured JSON commentary and rejects malformed or contradictory outputs', () => {
    const line = validateCommentaryOutput(
      JSON.stringify({ commentary: 'Driven through the covers for four!' }),
      { totalRuns: 4, wicket: false }
    );
    assert.equal(line, 'Driven through the covers for four!');

    for (const invalid of [
      '',
      'plain text without json',
      '{}',
      { commentary: 'ok' }, // too short (< 5)
      { commentary: '<b>Four!</b>' }, // HTML disallowed
      { commentary: 'x'.repeat(221) }, // too long
    ]) {
      assert.throws(() => validateCommentaryOutput(invalid, { totalRuns: 4 }));
    }

    assert.throws(
      () =>
        validateCommentaryOutput(
          { commentary: 'Driven cleanly for four runs!' },
          { totalRuns: 0, wicket: false }
        ),
      /contradicts/i
    );
  });
});

describe('AI Ball-by-Ball Commentary Generation, Retries, Outbox & WebSocket Events', () => {
  it('Generates concise grounded commentary for Four, Six, Dot, Wide, No-ball, and Wicket and prevents duplicate jobs', async () => {
    const match = await createTempMatch('types');
    const fan = await createTempUser({ name: 'Fan Viewer', suffix: 'types' });

    const seenInputs = [];
    const mockClient = {
      models: {
        generateContent: async ({ contents }) => {
          const jsonLine = contents.split('\n').pop();
          const parsedInput = JSON.parse(jsonLine);
          seenInputs.push(parsedInput);

          if (parsedInput.wicket) {
            return {
              text: JSON.stringify({
                commentary: 'Clean bowled! The batter has to walk back.',
              }),
            };
          }
          if (parsedInput.extraType === 'WIDE') {
            return {
              text: JSON.stringify({
                commentary: 'Way outside off, signaled wide by the umpire.',
              }),
            };
          }
          if (parsedInput.extraType === 'NO_BALL') {
            return {
              text: JSON.stringify({
                commentary: 'Overstepped for a no-ball and struck for four!',
              }),
            };
          }
          if (parsedInput.batterRuns === 6) {
            return {
              text: JSON.stringify({
                commentary: 'Launched high over deep midwicket for six!',
              }),
            };
          }
          if (parsedInput.batterRuns === 4) {
            return {
              text: JSON.stringify({
                commentary: 'Cracked through the gap for four!',
              }),
            };
          }
          return {
            text: JSON.stringify({
              commentary: 'Tight line, played defensively for a dot ball.',
            }),
          };
        },
      },
    };

    const commentaryService = createCommentaryService({
      client: mockClient,
      timeoutMs: 200,
    });

    const httpServer = http.createServer(app);
    const hub = new WebSocketHub({ heartbeatIntervalMs: 30000 });
    hub.attach(httpServer);

    await new Promise((r) => httpServer.listen(0, '127.0.0.1', r));
    const port = httpServer.address().port;

    const receivedCommentary = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${match.id}&since=0`, [
      WS_AUTH_PROTOCOL,
      fan.token,
    ]);
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === 'commentary') {
        receivedCommentary.push(msg);
      }
    });
    await new Promise((r) => ws.once('open', r));
    await sleep(30);

    const silentLogger = { warn: () => {}, error: () => {}, log: () => {} };
    const worker = new CommentaryWorkerManager({
      matchId: match.id,
      batchSize: 10,
      pollIntervalMs: 100,
      generateCommentary: (ball) => commentaryService.generateCommentary(ball),
      onCommentaryReady: (matchId, payload) =>
        hub.broadcastCommentary(matchId, payload),
      logger: silentLogger,
    });

    try {
      const deliveries = [
        { batterRuns: 4 },
        { batterRuns: 6 },
        { batterRuns: 0 },
        { extraType: 'WIDE', extras: 1 },
        { extraType: 'NO_BALL', extras: 1, batterRuns: 4 },
        { wicket: true, wicketType: 'BOWLED' },
      ];

      const ballIds = [];
      for (const d of deliveries) {
        const res = await recordDelivery(match.id, d);
        ballIds.push(res.ball.id);
      }

      // Duplicate job prevention: calling enqueue again ignores duplicate cleanly
      await enqueueCommentaryJob(ballIds[0]);
      await enqueueCommentaryJob(ballIds[0]);
      const countForBall0 = await prisma.aICommentary.count({
        where: { ballId: ballIds[0] },
      });
      assert.equal(countForBall0, 1);

      const batchResults = await worker.runOnce();
      assert.equal(batchResults.length, 6);
      assert.ok(batchResults.every((r) => r.status === 'READY'));

      // Re-running worker does nothing (idempotent)
      const secondRun = await worker.runOnce();
      assert.equal(secondRun.length, 0);

      await sleep(40);

      assert.equal(receivedCommentary.length, 6);
      assert.deepEqual(
        receivedCommentary.map((e) => ({ type: e.type, ballSeq: e.ballSeq })),
        [
          { type: 'commentary', ballSeq: 1 },
          { type: 'commentary', ballSeq: 2 },
          { type: 'commentary', ballSeq: 3 },
          { type: 'commentary', ballSeq: 4 },
          { type: 'commentary', ballSeq: 5 },
          { type: 'commentary', ballSeq: 6 },
        ]
      );
      assert.match(receivedCommentary[0].content, /four/i);
      assert.match(receivedCommentary[1].content, /six/i);
      assert.match(receivedCommentary[2].content, /dot/i);
      assert.match(receivedCommentary[3].content, /wide/i);
      assert.match(receivedCommentary[4].content, /no-ball/i);
      assert.match(receivedCommentary[5].content, /bowled|wicket|walk/i);

      // Verify all 6 rows persisted READY in PostgreSQL
      const savedJobs = await prisma.aICommentary.findMany({
        where: { ballId: { in: ballIds } },
      });
      assert.equal(savedJobs.length, 6);
      assert.ok(savedJobs.every((j) => j.status === 'READY' && j.content.length > 5));
    } finally {
      ws.close();
      await hub.close();
      await new Promise((r) => httpServer.close(r));
    }
  });

  it('Handles Gemini timeout, exponential-backoff retries, permanent FAILED state after outage, and idempotent recovery', async () => {
    const match = await createTempMatch('retry-outage');
    const rec = await recordDelivery(match.id, { batterRuns: 4 });
    const silentLogger = { warn: () => {}, error: () => {}, log: () => {} };

    // 1. Timeout on attempt 1, succeed on attempt 2
    let callNum = 0;
    const timeoutThenRecoverService = createCommentaryService({
      timeoutMs: 40,
      client: {
        models: {
          generateContent: async ({ config }) => {
            callNum += 1;
            if (callNum === 1) {
              return new Promise((resolve, reject) => {
                const t = setTimeout(() => resolve({ text: '{}' }), 200);
                if (config && config.abortSignal) {
                  config.abortSignal.addEventListener('abort', () => {
                    clearTimeout(t);
                    reject(new Error('Aborted due to timeout'));
                  });
                }
              });
            }
            return {
              text: JSON.stringify({
                commentary: 'Recovered on retry and driven for four!',
              }),
            };
          },
        },
      },
    });

    const broadcasts = [];
    const retryWorker = new CommentaryWorkerManager({
      matchId: match.id,
      baseBackoffMs: 25,
      maxBackoffMs: 200,
      generateCommentary: (b) => timeoutThenRecoverService.generateCommentary(b),
      onCommentaryReady: (mId, payload) => broadcasts.push({ mId, ...payload }),
      logger: silentLogger,
    });

    const firstTry = await retryWorker.runOnce();
    assert.equal(firstTry[0].status, 'PENDING');
    assert.equal(firstTry[0].attempts, 1);
    assert.equal(firstTry[0].retryDelayMs, 25);

    const midJob = await prisma.aICommentary.findUnique({
      where: { ballId: rec.ball.id },
    });
    assert.equal(midJob.status, 'PENDING');
    assert.equal(midJob.attempts, 1);
    assert.ok(midJob.lastError);

    await sleep(35);
    const secondTry = await retryWorker.runOnce();
    assert.equal(secondTry[0].status, 'READY');
    assert.equal(broadcasts.length, 1);
    assert.equal(broadcasts[0].content, 'Recovered on retry and driven for four!');

    // 2. Permanent outage exhausts maxAttempts (3) with exponential backoff (20ms, 40ms) -> FAILED
    const rec2 = await recordDelivery(match.id, { batterRuns: 6 });
    const outageWorker = new CommentaryWorkerManager({
      matchId: match.id,
      baseBackoffMs: 20,
      maxBackoffMs: 200,
      generateCommentary: async () => {
        throw new Error('Gemini 503 outage');
      },
      onCommentaryReady: (mId, payload) => broadcasts.push({ mId, ...payload }),
      logger: silentLogger,
    });

    const r1 = await outageWorker.runOnce();
    assert.equal(r1[0].status, 'PENDING');
    assert.equal(r1[0].retryDelayMs, 20);
    await sleep(30);

    const r2 = await outageWorker.runOnce();
    assert.equal(r2[0].status, 'PENDING');
    assert.equal(r2[0].retryDelayMs, 40); // doubled exponential backoff!
    await sleep(50);

    const r3 = await outageWorker.runOnce();
    assert.equal(r3[0].status, 'FAILED');
    assert.equal(r3[0].attempts, 3);

    const failedRow = await prisma.aICommentary.findUnique({
      where: { ballId: rec2.ball.id },
    });
    assert.equal(failedRow.status, 'FAILED');
    assert.equal(failedRow.attempts, 3);
    assert.match(failedRow.lastError, /Gemini 503 outage/);

    // No further attempts once FAILED
    const r4 = await outageWorker.runOnce();
    assert.equal(r4.length, 0);
    assert.equal(broadcasts.length, 1); // outage ball never broadcasted
  });

  it('Recovers stranded PROCESSING jobs after simulated worker crash/restart without duplicating commentary', async () => {
    const match = await createTempMatch('restart-recovery');
    const rec = await recordDelivery(match.id, { batterRuns: 2 });

    // Simulate Worker 1 claiming the job and crashing while status is PROCESSING
    await prisma.aICommentary.update({
      where: { ballId: rec.ball.id },
      data: {
        status: 'PROCESSING',
        attempts: 1,
        lockedAt: new Date(),
      },
    });

    const broadcasts = [];
    const silentLogger = { warn: () => {}, error: () => {}, log: () => {} };
    const recoveredWorker = new CommentaryWorkerManager({
      matchId: match.id,
      pollIntervalMs: 30,
      generateCommentary: async () => 'Punched into the deep for two runs.',
      onCommentaryReady: (mId, payload) => broadcasts.push({ mId, ...payload }),
      logger: silentLogger,
    });

    await recoveredWorker.start();
    await sleep(100);
    await recoveredWorker.stop();

    const finalJob = await prisma.aICommentary.findUnique({
      where: { ballId: rec.ball.id },
    });
    assert.equal(finalJob.status, 'READY');
    assert.equal(finalJob.content, 'Punched into the deep for two runs.');
    assert.equal(finalJob.lockedAt, null);
    assert.equal(broadcasts.length, 1);
    assert.equal(broadcasts[0].ballSeq, 1);
  });

  it('Broadcasts ball to clients immediately without waiting for slow/unavailable Gemini commentary and rolls back failed TX cleanly', async () => {
    const match = await createTempMatch('non-blocking');
    const fan = await createTempUser({ name: 'Fast Fan', suffix: 'nonblock' });

    const httpServer = http.createServer(app);
    const hub = new WebSocketHub({ heartbeatIntervalMs: 30000 });
    hub.attach(httpServer);
    await new Promise((r) => httpServer.listen(0, '127.0.0.1', r));
    const port = httpServer.address().port;

    const events = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws?matchId=${match.id}&since=0`, [
      WS_AUTH_PROTOCOL,
      fan.token,
    ]);
    ws.on('message', (raw) => {
      events.push({
        recvMs: performance.now(),
        payload: JSON.parse(raw.toString()),
      });
    });
    await new Promise((r) => ws.once('open', r));
    await sleep(25);

    const silentLogger = { warn: () => {}, error: () => {}, log: () => {} };
    // Simulate a slow Gemini provider taking 400ms
    const slowWorker = new CommentaryWorkerManager({
      matchId: match.id,
      pollIntervalMs: 500,
      generateCommentary: async () => {
        await sleep(400);
        return 'Delayed AI line delivered asynchronously!';
      },
      onCommentaryReady: (mId, payload) => hub.broadcastCommentary(mId, payload),
      logger: silentLogger,
    });

    const simulator = new MatchSimulatorManager({
      defaultIntervalMs: 5000,
      onBallRecorded: (ball) => hub.broadcastBall(ball),
      onCommentaryNotify: () => slowWorker.notify(),
      deliveryGenerator: () => ({ batterRuns: 4 }),
      logger: silentLogger,
    });

    try {
      await slowWorker.start();
      const startMs = performance.now();
      await simulator.startSimulator(match.id, { initialDelayMs: 0 });

      // Wait briefly (80ms) — WAY before Gemini's 400ms completes!
      await sleep(80);
      await simulator.stopSimulator(match.id);

      const ballEvent = events.find((e) => e.payload.type === 'ball');
      assert.ok(ballEvent, 'Ball event must reach WS client immediately');
      const ballDeliveryDurationMs = ballEvent.recvMs - startMs;
      assert.ok(
        ballDeliveryDurationMs < 200,
        `Expected non-blocking ball broadcast (<200ms), got ${ballDeliveryDurationMs}ms`
      );

      // Commentary has NOT finished yet at 80ms
      assert.equal(
        events.some((e) => e.payload.type === 'commentary'),
        false
      );

      // Wait for slow Gemini commentary (400ms+) to finish and arrive separately
      await sleep(550);
      const commentaryEvent = events.find(
        (e) => e.payload.type === 'commentary'
      );
      assert.ok(commentaryEvent, 'Commentary event should arrive later separately');
      assert.equal(commentaryEvent.payload.ballSeq, ballEvent.payload.seq);
      assert.equal(
        commentaryEvent.payload.content,
        'Delayed AI line delivered asynchronously!'
      );

      // Transaction rollback check: rolling back ball tx also rolls back AICommentary outbox job
      await assert.rejects(
        () =>
          prisma.$transaction(async (tx) => {
            const inner = await applyDeliveryInTransaction(tx, match.id, {
              batterRuns: 1,
            });
            const jobInsideTx = await tx.aICommentary.findUnique({
              where: { ballId: inner.ball.id },
            });
            assert.equal(jobInsideTx.status, 'PENDING');
            throw new Error('Force rollback');
          }),
        /Force rollback/
      );

      const totalBalls = await prisma.ball.count({ where: { matchId: match.id } });
      assert.equal(totalBalls, 1);
    } finally {
      await simulator.stopAllSimulators();
      await slowWorker.stop();
      ws.close();
      await hub.close();
      await new Promise((r) => httpServer.close(r));
    }
  });
});
