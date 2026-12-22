const { after, before, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const bcrypt = require('bcryptjs');

const app = require('../src/app');
const env = require('../src/config/env');
const { getPrismaClient, disconnectDatabase } = require('../src/config/prisma');
const { recordDelivery } = require('../src/services/scoringService');
const {
  MatchSimulatorManager,
  generateRealisticDelivery,
  stopAllSimulators,
} = require('../src/simulator/matchSimulator');

const runId = `sim-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
const fanEmail = `sim-fan-${runId}@krikbuzz.test`;
const adminEmail = `sim-admin-${runId}@krikbuzz.test`;
const password = 'SimPassword123';
const createdMatchIds = [];

let prisma;
let server;
let baseUrl;
let fanToken;
let adminToken;

const silentLogger = {
  log: () => {},
  warn: () => {},
  error: () => {},
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function createTempMatch(suffix, overrides = {}) {
  const id = `${runId}-${suffix}`;
  createdMatchIds.push(id);

  await prisma.match.create({
    data: {
      id,
      title: `Simulator Test Match ${suffix}`,
      status: overrides.status || 'LIVE',
      currentInnings: overrides.currentInnings || 1,
      state: {
        create: {
          innings: overrides.currentInnings || 1,
          totalRuns: 0,
          wickets: 0,
          legalBalls: 0,
          runRate: 0,
        },
      },
      innings: {
        create: {
          inningsNumber: overrides.currentInnings || 1,
          battingTeam: 'India',
          bowlingTeam: 'Australia',
          status:
            overrides.status === 'INNINGS_BREAK' ||
            overrides.status === 'COMPLETED'
              ? 'COMPLETED'
              : 'IN_PROGRESS',
        },
      },
    },
  });

  return id;
}

async function requestJson(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  const body = await response.json();
  return { status: response.status, body };
}

before(async () => {
  prisma = getPrismaClient();
  assert.ok(prisma, 'Prisma client must be initialized (check DATABASE_URL)');
  assert.ok(env.jwtSecret, 'JWT_SECRET must be set');

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;

  const signupRes = await requestJson('/api/auth/signup', {
    method: 'POST',
    body: JSON.stringify({
      name: 'Simulator Fan',
      email: fanEmail,
      password,
    }),
  });
  assert.equal(signupRes.status, 201);
  fanToken = signupRes.body.token;

  const adminHash = await bcrypt.hash(password, 10);
  await prisma.user.create({
    data: {
      name: 'Simulator Admin',
      email: adminEmail,
      passwordHash: adminHash,
      role: 'ADMIN',
    },
  });

  const loginRes = await requestJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({
      email: adminEmail,
      password,
    }),
  });
  assert.equal(loginRes.status, 200);
  adminToken = loginRes.body.token;
});

after(async () => {
  await stopAllSimulators();

  if (prisma) {
    if (createdMatchIds.length > 0) {
      await prisma.match.deleteMany({
        where: { id: { in: createdMatchIds } },
      });
    }
    await prisma.user.deleteMany({
      where: { email: { in: [fanEmail, adminEmail] } },
    });
  }

  if (server && server.listening) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDatabase();
});

describe('Cricket Simulator Service', () => {
  it('1 & 2. Simulator starts cleanly and prevents duplicate loops under repeated or concurrent calls', async () => {
    const matchId = await createTempMatch('no-duplicate');
    const manager = new MatchSimulatorManager({
      defaultIntervalMs: 500,
      logger: silentLogger,
    });

    const [r1, r2] = await Promise.all([
      manager.startSimulator(matchId, { initialDelayMs: 500 }),
      manager.startSimulator(matchId, { initialDelayMs: 500 }),
    ]);

    const startedCount = [r1, r2].filter((r) => r.started).length;
    const alreadyCount = [r1, r2].filter((r) => r.alreadyRunning).length;
    assert.equal(startedCount, 1);
    assert.equal(alreadyCount, 1);

    const r3 = await manager.startSimulator(matchId, { initialDelayMs: 500 });
    assert.equal(r3.started, false);
    assert.equal(r3.alreadyRunning, true);
    assert.equal(r3.status, 'already_running');
    assert.equal(manager.simulators.size, 1);

    await manager.stopAllSimulators();
    assert.equal(manager.getStatus(matchId).running, false);
  });

  it('3, 4, 5 & 6. Generates at least one ball every 3 seconds, persists all balls, increases seq, and updates scoreboard', async () => {
    const matchId = await createTempMatch('real-3s');
    const manager = new MatchSimulatorManager({
      defaultIntervalMs: 3000,
      logger: silentLogger,
    });

    const startRes = await manager.startSimulator(matchId, {
      intervalMs: 3000,
      initialDelayMs: 0,
    });
    assert.equal(startRes.started, true);

    // Wait 3.4s at real 3000ms interval -> initial ball (~0s) + second ball (~3.0s)
    await sleep(3400);
    await manager.stopSimulator(matchId);

    const balls = await prisma.ball.findMany({
      where: { matchId },
      orderBy: { seq: 'asc' },
    });
    const state = await prisma.matchState.findUnique({ where: { matchId } });

    assert.ok(
      balls.length >= 2,
      `Expected at least 2 balls over 3.4s at 3000ms interval, got ${balls.length}`
    );

    const expectedSeqs = balls.map((_, idx) => idx + 1);
    assert.deepEqual(
      balls.map((b) => b.seq),
      expectedSeqs
    );

    const expectedRuns = balls.reduce((sum, b) => sum + b.totalRuns, 0);
    const expectedWickets = balls.filter((b) => b.wicket).length;
    const expectedLegalBalls = balls.filter((b) => b.legal).length;

    assert.equal(state.totalRuns, expectedRuns);
    assert.equal(state.wickets, expectedWickets);
    assert.equal(state.legalBalls, expectedLegalBalls);
  });

  it('8. Resumes safely after simulated restart without resetting seq or scoreboard, and handles innings transitions & completion', async () => {
    const matchId = await createTempMatch('restart');

    // Pre-existing state before backend restart
    await recordDelivery(matchId, { batterRuns: 4 });
    await recordDelivery(matchId, { extraType: 'WIDE' });
    await recordDelivery(matchId, { batterRuns: 6 });

    // Fresh manager instance simulating a restarted backend process
    const restartedManager = new MatchSimulatorManager({
      defaultIntervalMs: 100,
      logger: silentLogger,
      deliveryGenerator: () => ({ batterRuns: 2 }),
    });

    await restartedManager.startSimulator(matchId, {
      intervalMs: 80,
      initialDelayMs: 0,
      maxOvers: 1,
      autoRestartOnComplete: false,
    });

    // Wait enough ticks for innings 1 completion (INNINGS_BREAK) -> auto innings 2 -> completion
    for (let i = 0; i < 40; i += 1) {
      if (!restartedManager.getStatus(matchId).running) {
        break;
      }
      await sleep(50);
    }

    await restartedManager.stopSimulator(matchId);

    const balls = await prisma.ball.findMany({
      where: { matchId },
      orderBy: { seq: 'asc' },
    });
    const finalMatch = await prisma.match.findUnique({ where: { id: matchId } });

    // First 3 deliveries preserved intact with seq 1..3, resumed balls start at seq 4
    assert.equal(balls[0].seq, 1);
    assert.equal(balls[0].batterRuns, 4);
    assert.equal(balls[1].seq, 2);
    assert.equal(balls[1].extraType, 'WIDE');
    assert.equal(balls[2].seq, 3);
    assert.equal(balls[2].batterRuns, 6);
    assert.equal(balls[3].seq, 4);

    // Verify innings transition + match completion occurred cleanly
    assert.equal(finalMatch.currentInnings, 2);
    assert.equal(finalMatch.status, 'COMPLETED');
    assert.equal(restartedManager.getStatus(matchId).running, false);

    // Subsequent balls in sequence strictly monotonic 1..N
    assert.deepEqual(
      balls.map((b) => b.seq),
      balls.map((_, i) => i + 1)
    );
  });

  it('Handles transient database errors with backoff and recovers on next tick', async () => {
    const matchId = await createTempMatch('db-error');
    let attempts = 0;

    const flakyManager = new MatchSimulatorManager({
      defaultIntervalMs: 60,
      logger: silentLogger,
      deliveryGenerator: () => ({ batterRuns: 1 }),
      recordDelivery: async (...args) => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error('Simulated transient DB disconnect');
        }
        return recordDelivery(...args);
      },
    });

    await flakyManager.startSimulator(matchId, {
      intervalMs: 60,
      initialDelayMs: 0,
    });

    await sleep(300);
    await flakyManager.stopSimulator(matchId);

    const status = flakyManager.getStatus(matchId);
    assert.ok(attempts >= 2);
    assert.equal(status.consecutiveErrors, 0);
    assert.equal(status.lastError, null);
    assert.ok(status.ticksExecuted >= 1);
  });

  it('Realistic delivery generator produces valid delivery inputs', () => {
    for (let i = 0; i < 50; i += 1) {
      const sample = generateRealisticDelivery();
      assert.equal(typeof sample, 'object');
    }
  });
});

describe('POST /api/matches/:id/simulate Authorization & Control', () => {
  it('7. Rejects unauthenticated (401) and FAN (403) requests, allows ADMIN (200), and prevents duplicate start', async () => {
    const matchId = await createTempMatch('api-control');

    const unauthRes = await requestJson(`/api/matches/${matchId}/simulate`, {
      method: 'POST',
      body: JSON.stringify({ action: 'start' }),
    });
    assert.equal(unauthRes.status, 401);

    const fanRes = await requestJson(`/api/matches/${matchId}/simulate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${fanToken}` },
      body: JSON.stringify({ action: 'start' }),
    });
    assert.equal(fanRes.status, 403);

    const adminStartRes = await requestJson(
      `/api/matches/${matchId}/simulate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'start', intervalMs: 2500 }),
      }
    );
    assert.equal(adminStartRes.status, 200);
    assert.equal(adminStartRes.body.status, 'started');
    assert.equal(adminStartRes.body.running, true);
    assert.equal(adminStartRes.body.simulator.intervalMs, 2500);

    // Repeated ADMIN start is idempotent and does not spawn a second loop
    const adminSecondStartRes = await requestJson(
      `/api/matches/${matchId}/simulate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'start' }),
      }
    );
    assert.equal(adminSecondStartRes.status, 200);
    assert.equal(adminSecondStartRes.body.status, 'already_running');
    assert.equal(adminSecondStartRes.body.running, true);

    const adminStatusRes = await requestJson(
      `/api/matches/${matchId}/simulate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'status' }),
      }
    );
    assert.equal(adminStatusRes.status, 200);
    assert.equal(adminStatusRes.body.running, true);

    const adminStopRes = await requestJson(
      `/api/matches/${matchId}/simulate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'stop' }),
      }
    );
    assert.equal(adminStopRes.status, 200);
    assert.equal(adminStopRes.body.status, 'stopped');
    assert.equal(adminStopRes.body.running, false);
  });

  it('Validates match existence (404), ID format (400), action/interval (400), and completed match (409)', async () => {
    const missingRes = await requestJson('/api/matches/missing-match-99/simulate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'start' }),
    });
    assert.equal(missingRes.status, 404);

    const badIdRes = await requestJson('/api/matches/bad$id/simulate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ action: 'start' }),
    });
    assert.equal(badIdRes.status, 400);

    const completedMatchId = await createTempMatch('completed-api', {
      status: 'COMPLETED',
    });

    const badActionRes = await requestJson(
      `/api/matches/${completedMatchId}/simulate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'explode' }),
      }
    );
    assert.equal(badActionRes.status, 400);

    const badIntervalRes = await requestJson(
      `/api/matches/${completedMatchId}/simulate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'start', intervalMs: 10 }),
      }
    );
    assert.equal(badIntervalRes.status, 400);

    const completedStartRes = await requestJson(
      `/api/matches/${completedMatchId}/simulate`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: JSON.stringify({ action: 'start' }),
      }
    );
    assert.equal(completedStartRes.status, 409);
  });
});
