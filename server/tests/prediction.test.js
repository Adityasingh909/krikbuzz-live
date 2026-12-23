const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const bcrypt = require('bcryptjs');

const env = require('../src/config/env');
const app = require('../src/app');
const { getPrismaClient, disconnectDatabase } = require('../src/config/prisma');
const { signAuthToken } = require('../src/utils/jwt');
const {
  recordDelivery,
  applyDeliveryInTransaction,
  startNextInnings,
} = require('../src/services/scoringService');
const {
  toBallOverNumber,
  fromBallOverNumber,
  runsToBucket,
  calculatePredictionPoints,
  scoreOverPredictions,
} = require('../src/services/predictionService');

let prisma;
let server;
let baseUrl;
const createdMatchIds = [];
const createdUserIds = [];
const runId = `pred-${Date.now()}`;

async function createTempUser({ name, role = 'FAN', suffix }) {
  const passwordHash = await bcrypt.hash('PredPass123!', 4);
  const user = await prisma.user.create({
    data: {
      name,
      email: `${runId}-${suffix}@krikbuzz.test`,
      passwordHash,
      role,
    },
  });
  createdUserIds.push(user.id);
  const token = signAuthToken(user);
  return { user, token };
}

async function createTempMatch(suffix, options = {}) {
  const id = `${runId}-${suffix}`;
  createdMatchIds.push(id);
  return prisma.match.create({
    data: {
      id,
      title: `Prediction Test Match (${suffix})`,
      status: options.status || 'LIVE',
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

async function requestJson(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }

  return { status: response.status, body: json };
}

before(async () => {
  assert.ok(env.databaseUrl, 'DATABASE_URL must be configured');
  assert.ok(env.jwtSecret, 'JWT_SECRET must be configured');
  prisma = getPrismaClient();

  server = http.createServer(app);
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  if (prisma && createdMatchIds.length > 0) {
    await prisma.match.deleteMany({
      where: { id: { in: createdMatchIds } },
    });
  }
  if (prisma && createdUserIds.length > 0) {
    await prisma.user.deleteMany({
      where: { id: { in: createdUserIds } },
    });
  }
  if (server && server.listening) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDatabase();
});

describe('Prediction Deterministic Scoring & Over Numbering (Unit)', () => {
  it('Maps over numbers consistently between 1-based Prediction.over and 0-based Ball.overNumber', () => {
    assert.equal(toBallOverNumber(1), 0);
    assert.equal(toBallOverNumber(6), 5);
    assert.equal(toBallOverNumber(20), 19);
    assert.equal(fromBallOverNumber(0), 1);
    assert.equal(fromBallOverNumber(5), 6);

    assert.throws(() => toBallOverNumber(0), /between 1 and 20/i);
    assert.throws(() => toBallOverNumber(21), /between 1 and 20/i);
  });

  it('Maps run totals to deterministic buckets (0-5, 6-10, 11+)', () => {
    assert.equal(runsToBucket(0), '0-5');
    assert.equal(runsToBucket(5), '0-5');
    assert.equal(runsToBucket(6), '6-10');
    assert.equal(runsToBucket(10), '6-10');
    assert.equal(runsToBucket(11), '11+');
    assert.equal(runsToBucket(26), '11+');
  });

  it('Awards 10 pts exact, 3 pts adjacent, and 0 pts otherwise', () => {
    assert.equal(calculatePredictionPoints('0-5', 0), 10);
    assert.equal(calculatePredictionPoints('0-5', 5), 10);
    assert.equal(calculatePredictionPoints('0-5', 8), 3);
    assert.equal(calculatePredictionPoints('0-5', 14), 0);

    assert.equal(calculatePredictionPoints('6-10', 3), 3);
    assert.equal(calculatePredictionPoints('6-10', 7), 10);
    assert.equal(calculatePredictionPoints('6-10', 12), 3);

    assert.equal(calculatePredictionPoints('11+', 2), 0);
    assert.equal(calculatePredictionPoints('11+', 9), 3);
    assert.equal(calculatePredictionPoints('11+', 11), 10);
  });
});

describe('Prediction Submission, Auth & Locking (HTTP + PostgreSQL)', () => {
  it('Requires JWT, allows FAN only (rejects ADMIN 403), and validates fields & buckets', async () => {
    const match = await createTempMatch('validation');
    const fan = await createTempUser({ name: 'Fan One', role: 'FAN', suffix: 'vfan' });
    const admin = await createTempUser({
      name: 'Admin User',
      role: 'ADMIN',
      suffix: 'vadmin',
    });

    const unauthRes = await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      body: { innings: 1, over: 2, bucket: '6-10' },
    });
    assert.equal(unauthRes.status, 401);

    const adminRes = await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      token: admin.token,
      body: { innings: 1, over: 2, bucket: '6-10' },
    });
    assert.equal(adminRes.status, 403);

    const badBucket = await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      token: fan.token,
      body: { innings: 1, over: 2, bucket: '0-6' },
    });
    assert.equal(badBucket.status, 400);

    const badOver = await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      token: fan.token,
      body: { innings: 1, over: 0, bucket: '0-5' },
    });
    assert.equal(badOver.status, 400);

    const badInnings = await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      token: fan.token,
      body: { innings: 3, over: 1, bucket: '0-5' },
    });
    assert.equal(badInnings.status, 400);

    const missingMatch = await requestJson(
      '/api/matches/missing-match-id/predictions',
      {
        method: 'POST',
        token: fan.token,
        body: { innings: 1, over: 1, bucket: '6-10' },
      }
    );
    assert.equal(missingMatch.status, 404);

    const validRes = await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      token: fan.token,
      body: { innings: 1, over: 2, bucket: '6-10' },
    });
    assert.equal(validRes.status, 201);
    assert.equal(validRes.body.prediction.userId, fan.user.id);
    assert.equal(validRes.body.prediction.matchId, match.id);
    assert.equal(validRes.body.prediction.innings, 1);
    assert.equal(validRes.body.prediction.over, 2);
    assert.equal(validRes.body.prediction.bucket, '6-10');
    assert.equal(validRes.body.prediction.points, 0);
    assert.equal(validRes.body.prediction.scoredAt, null);

    // GET /api/matches/:id/predictions requires auth and scopes strictly to caller.
    const unauthGet = await requestJson(`/api/matches/${match.id}/predictions`);
    assert.equal(unauthGet.status, 401);

    const missingGet = await requestJson('/api/matches/missing-match-id/predictions', {
      token: fan.token,
    });
    assert.equal(missingGet.status, 404);

    const myPreds = await requestJson(`/api/matches/${match.id}/predictions`, {
      token: fan.token,
    });
    assert.equal(myPreds.status, 200);
    assert.equal(myPreds.body.matchId, match.id);
    assert.equal(myPreds.body.predictions.length, 1);
    assert.equal(myPreds.body.predictions[0].id, validRes.body.prediction.id);

    const adminPreds = await requestJson(`/api/matches/${match.id}/predictions`, {
      token: admin.token,
    });
    assert.equal(adminPreds.status, 200);
    assert.deepEqual(adminPreds.body.predictions, []);
  });

  it('Rejects duplicate prediction sequentially and handles concurrent duplicates cleanly (1x 201, 4x 409)', async () => {
    const match = await createTempMatch('dup-concurrent');
    const fan = await createTempUser({ name: 'Dup Fan', role: 'FAN', suffix: 'dupfan' });
    const otherFan = await createTempUser({
      name: 'Other Fan',
      role: 'FAN',
      suffix: 'otherfan',
    });

    const first = await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      token: fan.token,
      body: { innings: 1, over: 3, bucket: '0-5' },
    });
    assert.equal(first.status, 201);

    const second = await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      token: fan.token,
      body: { innings: 1, over: 3, bucket: '11+' },
    });
    assert.equal(second.status, 409);

    // Different FAN on the same over is allowed.
    const otherRes = await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      token: otherFan.token,
      body: { innings: 1, over: 3, bucket: '6-10' },
    });
    assert.equal(otherRes.status, 201);

    // 5 concurrent requests from the same user for over 4 -> strictly 1 succeeds, 4 reject with 409.
    const concurrentResults = await Promise.all(
      Array.from({ length: 5 }, (_, idx) =>
        requestJson(`/api/matches/${match.id}/predictions`, {
          method: 'POST',
          token: fan.token,
          body: {
            innings: 1,
            over: 4,
            bucket: idx % 2 === 0 ? '6-10' : '11+',
          },
        })
      )
    );

    const createdCount = concurrentResults.filter((r) => r.status === 201).length;
    const conflictCount = concurrentResults.filter((r) => r.status === 409).length;
    assert.equal(createdCount, 1);
    assert.equal(conflictCount, 4);

    const rowsInDb = await prisma.prediction.findMany({
      where: { userId: fan.user.id, matchId: match.id, innings: 1, over: 4 },
    });
    assert.equal(rowsInDb.length, 1);
  });

  it('Locks predictions when first delivery of target over commits (including a wide) and locks completed innings/matches', async () => {
    const match = await createTempMatch('locking');
    const fan = await createTempUser({ name: 'Lock Fan', role: 'FAN', suffix: 'lockfan' });

    // Over 1 is unlocked before any ball commits.
    const beforeBall = await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      token: fan.token,
      body: { innings: 1, over: 1, bucket: '0-5' },
    });
    assert.equal(beforeBall.status, 201);

    // Bowl a WIDE on ball 1 of Over 1 -> locks Over 1 while leaving Over 2 open.
    await recordDelivery(match.id, { extraType: 'WIDE' });
    const fan2 = await createTempUser({
      name: 'Late Fan',
      role: 'FAN',
      suffix: 'latefan',
    });

    const afterWideOver1 = await requestJson(
      `/api/matches/${match.id}/predictions`,
      {
        method: 'POST',
        token: fan2.token,
        body: { innings: 1, over: 1, bucket: '6-10' },
      }
    );
    assert.equal(afterWideOver1.status, 409);

    // Over 2 stays open while Over 1 is in progress.
    const over2DuringOver1 = await requestJson(
      `/api/matches/${match.id}/predictions`,
      {
        method: 'POST',
        token: fan2.token,
        body: { innings: 1, over: 2, bucket: '11+' },
      }
    );
    assert.equal(over2DuringOver1.status, 201);

    // Finish Over 1 (6 legal balls); Over 2 is STILL open before its first ball commits.
    for (let i = 0; i < 6; i += 1) {
      await recordDelivery(match.id, { batterRuns: 1 });
    }

    const over2BeforeFirstBall = await requestJson(
      `/api/matches/${match.id}/predictions`,
      {
        method: 'POST',
        token: fan.token,
        body: { innings: 1, over: 2, bucket: '6-10' },
      }
    );
    assert.equal(over2BeforeFirstBall.status, 201);

    // Concurrent race: bowl first ball of Over 2 alongside a late fan prediction for Over 2.
    const fan3 = await createTempUser({
      name: 'Race Fan',
      role: 'FAN',
      suffix: 'racefan',
    });
    const [ballResult, racePred] = await Promise.all([
      recordDelivery(match.id, { batterRuns: 4 }),
      requestJson(`/api/matches/${match.id}/predictions`, {
        method: 'POST',
        token: fan3.token,
        body: { innings: 1, over: 2, bucket: '6-10' },
      }),
    ]);

    assert.equal(ballResult.ball.overNumber, 1);
    // Must be deterministically either committed BEFORE ball #1 (201) or rejected AFTER ball #1 (409).
    assert.ok([201, 409].includes(racePred.status));

    // After Over 2 has started, another fan cannot submit for Over 2.
    const fan4 = await createTempUser({
      name: 'Too Late Fan',
      role: 'FAN',
      suffix: 'toolate',
    });
    const afterOver2Started = await requestJson(
      `/api/matches/${match.id}/predictions`,
      {
        method: 'POST',
        token: fan4.token,
        body: { innings: 1, over: 2, bucket: '0-5' },
      }
    );
    assert.equal(afterOver2Started.status, 409);

    // Complete Innings 1 using maxOvers=1 scenario on another match to verify completed-innings & completed-match lock.
    const shortMatch = await createTempMatch('short');
    await recordDelivery(shortMatch.id, { batterRuns: 1 }, { maxOvers: 1 });
    for (let i = 0; i < 4; i += 1) {
      await recordDelivery(shortMatch.id, { batterRuns: 1 }, { maxOvers: 1 });
    }
    const endInn1 = await recordDelivery(
      shortMatch.id,
      { batterRuns: 1 },
      { maxOvers: 1 }
    );
    assert.equal(endInn1.match.status, 'INNINGS_BREAK');

    const predInn1Completed = await requestJson(
      `/api/matches/${shortMatch.id}/predictions`,
      {
        method: 'POST',
        token: fan.token,
        body: { innings: 1, over: 2, bucket: '0-5' },
      }
    );
    assert.equal(predInn1Completed.status, 409);

    // Innings 2 is open during innings break before Innings 2 starts.
    const predInn2PreStart = await requestJson(
      `/api/matches/${shortMatch.id}/predictions`,
      {
        method: 'POST',
        token: fan.token,
        body: { innings: 2, over: 1, bucket: '6-10' },
      }
    );
    assert.equal(predInn2PreStart.status, 201);

    await startNextInnings(shortMatch.id);
    for (let w = 0; w < 10; w += 1) {
      await recordDelivery(shortMatch.id, { wicket: true, wicketType: 'BOWLED' });
    }

    const predAfterCompleted = await requestJson(
      `/api/matches/${shortMatch.id}/predictions`,
      {
        method: 'POST',
        token: fan2.token,
        body: { innings: 2, over: 5, bucket: '0-5' },
      }
    );
    assert.equal(predAfterCompleted.status, 409);
  });
});

describe('Prediction Scoring, Extras, Idempotency & Leaderboard', () => {
  it('Scores exact (10), adjacent (3), and miss (0) including extras, prevents double scoring, and sorts leaderboard deterministically', async () => {
    const match = await createTempMatch('scoring-board');
    const fanExact = await createTempUser({
      name: 'Alice Exact',
      role: 'FAN',
      suffix: 'exact',
    });
    const fanAdjLow = await createTempUser({
      name: 'Bob Low',
      role: 'FAN',
      suffix: 'adjlow',
    });
    const fanAdjHigh = await createTempUser({
      name: 'Charlie High',
      role: 'FAN',
      suffix: 'adjhigh',
    });
    const fanTieA = await createTempUser({
      name: 'Diana Tie',
      role: 'FAN',
      suffix: 'tiea',
    });

    // Empty & missing/invalid leaderboard checks before any predictions
    const badBoard = await requestJson('/api/matches/bad!id/leaderboard');
    assert.equal(badBoard.status, 400);
    const missingBoard = await requestJson('/api/matches/no-such-match/leaderboard');
    assert.equal(missingBoard.status, 404);
    const emptyBoard = await requestJson(`/api/matches/${match.id}/leaderboard`);
    assert.equal(emptyBoard.status, 200);
    assert.deepEqual(emptyBoard.body, { matchId: match.id, leaderboard: [] });

    // Over 1 predictions
    await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      token: fanExact.token,
      body: { innings: 1, over: 1, bucket: '6-10' },
    });
    await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      token: fanAdjLow.token,
      body: { innings: 1, over: 1, bucket: '0-5' },
    });
    await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      token: fanAdjHigh.token,
      body: { innings: 1, over: 1, bucket: '11+' },
    });
    await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      token: fanTieA.token,
      body: { innings: 1, over: 1, bucket: '0-5' },
    });

    // Over 2 predictions (predicting ahead)
    await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      token: fanExact.token,
      body: { innings: 1, over: 2, bucket: '6-10' }, // will get 3 pts when Over 2 has 2 runs
    });
    await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      token: fanAdjHigh.token,
      body: { innings: 1, over: 2, bucket: '11+' }, // will get 0 pts when Over 2 has 2 runs
    });
    await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      token: fanTieA.token,
      body: { innings: 1, over: 2, bucket: '0-5' }, // will get 10 pts when Over 2 has 2 runs (total = 3 + 10 = 13)
    });

    // Score cannot run prematurely on incomplete Over 1
    await assert.rejects(
      () => scoreOverPredictions(match.id, 1, 1),
      (err) => {
        assert.equal(err.statusCode, 409);
        return true;
      }
    );

    // Over 1 deliveries: batter runs = 1, extras = 1 (WIDE) + 1 (NO_BALL+4=5) + 2 (LEG_BYE) = 9 runs total -> bucket "6-10"!
    // Batter runs alone would be only 5 ("0-5"), proving extras MUST be included.
    const over1Deliveries = [
      { extraType: 'WIDE', extras: 1 }, // 1 run, illegal
      { extraType: 'NO_BALL', extras: 1, batterRuns: 4 }, // 5 runs, illegal
      { extraType: 'LEG_BYE', extras: 2 }, // 2 runs, legal 1
      { batterRuns: 1 }, // 1 run, legal 2
      { batterRuns: 0 }, // 0 runs, legal 3
      { batterRuns: 0 }, // 0 runs, legal 4
      { batterRuns: 0 }, // 0 runs, legal 5
      { batterRuns: 0 }, // 0 runs, legal 6 -> completes Over 1 (9 runs -> "6-10")
    ];

    let over1End;
    for (const d of over1Deliveries) {
      over1End = await recordDelivery(match.id, d);
    }

    assert.equal(over1End.events.overCompleted, true);
    assert.equal(over1End.events.predictionScoring.actualRuns, 9);
    assert.equal(over1End.events.predictionScoring.actualBucket, '6-10');
    assert.equal(over1End.events.predictionScoring.scoredCount, 4);

    // Reprocessing Over 1 sequentially and concurrently must NEVER award double points!
    const reprocessResults = await Promise.all([
      scoreOverPredictions(match.id, 1, 1),
      scoreOverPredictions(match.id, 1, 1),
    ]);
    for (const res of reprocessResults) {
      assert.equal(res.scoredCount, 0);
      assert.equal(res.alreadyScored, true);
    }

    // Complete Over 2 with 2 runs -> bucket "0-5"
    for (let i = 0; i < 4; i += 1) {
      await recordDelivery(match.id, { batterRuns: 0 });
    }
    await recordDelivery(match.id, { extraType: 'BYE', extras: 2 });
    const over2End = await recordDelivery(match.id, { batterRuns: 0 });
    assert.equal(over2End.events.overCompleted, true);
    assert.equal(over2End.events.predictionScoring.actualRuns, 2);
    assert.equal(over2End.events.predictionScoring.actualBucket, '0-5');
    assert.equal(over2End.events.predictionScoring.scoredCount, 3);

    // Check tied leaderboard ordering: Alice (10+3=13, 1 correct, 2 preds) vs Diana (3+10=13, 1 correct, 2 preds)
    // Total points equal (13), correct equal (1), total equal (2) -> deterministic tie-break by displayName ASC (Alice < Diana)!
    // Add FanAdjLow one more exact prediction? Skip - check Bob (3 pts, 0 correct, 1 pred) vs Charlie (3+0=3 pts, 0 correct, 2 preds)
    // Total points equal (3), correct equal (0) -> fewer predictions wins tie-break: Bob (1 pred) before Charlie (2 preds)!
    const leaderboardRes = await requestJson(`/api/matches/${match.id}/leaderboard`);
    assert.equal(leaderboardRes.status, 200);
    assert.equal(leaderboardRes.body.matchId, match.id);
    assert.deepEqual(leaderboardRes.body.leaderboard, [
      {
        rank: 1,
        userId: fanExact.user.id,
        displayName: 'Alice Exact',
        totalPoints: 13,
        correctPredictions: 1,
        totalPredictions: 2,
      },
      {
        rank: 2,
        userId: fanTieA.user.id,
        displayName: 'Diana Tie',
        totalPoints: 13,
        correctPredictions: 1,
        totalPredictions: 2,
      },
      {
        rank: 3,
        userId: fanAdjLow.user.id,
        displayName: 'Bob Low',
        totalPoints: 3,
        correctPredictions: 0,
        totalPredictions: 1,
      },
      {
        rank: 4,
        userId: fanAdjHigh.user.id,
        displayName: 'Charlie High',
        totalPoints: 3,
        correctPredictions: 0,
        totalPredictions: 2,
      },
    ]);

    // Ensure zero private fields leaked
    for (const row of leaderboardRes.body.leaderboard) {
      assert.equal(row.email, undefined);
      assert.equal(row.passwordHash, undefined);
      assert.equal(row.role, undefined);
    }

    // Verify GET /api/matches/:id/predictions returns persisted points & isolation per fan
    const alicePreds = await requestJson(`/api/matches/${match.id}/predictions`, {
      token: fanExact.token,
    });
    assert.equal(alicePreds.status, 200);
    assert.deepEqual(
      alicePreds.body.predictions.map((p) => ({
        innings: p.innings,
        over: p.over,
        bucket: p.bucket,
        points: p.points,
        hasScoredAt: p.scoredAt !== null,
      })),
      [
        { innings: 1, over: 1, bucket: '6-10', points: 10, hasScoredAt: true },
        { innings: 1, over: 2, bucket: '6-10', points: 3, hasScoredAt: true },
      ]
    );

    const charliePreds = await requestJson(`/api/matches/${match.id}/predictions`, {
      token: fanAdjHigh.token,
    });
    assert.equal(charliePreds.status, 200);
    assert.deepEqual(
      charliePreds.body.predictions.map((p) => ({
        over: p.over,
        points: p.points,
      })),
      [
        { over: 1, points: 3 },
        { over: 2, points: 0 },
      ]
    );

    // Inspect actual PostgreSQL Prediction rows directly
    const dbPredictions = await prisma.prediction.findMany({
      where: { matchId: match.id },
      orderBy: [{ over: 'asc' }, { userId: 'asc' }],
    });
    assert.equal(dbPredictions.length, 7);
    assert.ok(dbPredictions.every((p) => p.scoredAt instanceof Date));
  });

  it('Rolls back prediction scoring atomically if ball transaction fails on ball 6', async () => {
    const match = await createTempMatch('rollback-scoring');
    const fan = await createTempUser({
      name: 'Rollback Fan',
      role: 'FAN',
      suffix: 'rbfan',
    });

    await requestJson(`/api/matches/${match.id}/predictions`, {
      method: 'POST',
      token: fan.token,
      body: { innings: 1, over: 1, bucket: '6-10' },
    });

    for (let i = 0; i < 5; i += 1) {
      await recordDelivery(match.id, { batterRuns: 1 });
    }

    await assert.rejects(
      () =>
        prisma.$transaction(async (tx) => {
          const result = await applyDeliveryInTransaction(tx, match.id, {
            batterRuns: 2,
          });
          assert.equal(result.events.predictionScoring.scoredCount, 1);
          throw new Error('Force rollback after scoring');
        }),
      /Force rollback after scoring/
    );

    const saved = await prisma.prediction.findUnique({
      where: {
        userId_matchId_innings_over: {
          userId: fan.user.id,
          matchId: match.id,
          innings: 1,
          over: 1,
        },
      },
    });
    assert.equal(saved.points, 0);
    assert.equal(saved.scoredAt, null);
  });
});
