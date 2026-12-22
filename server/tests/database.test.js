const { after, before, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcryptjs');

const authService = require('../src/services/authService');
const { getPrismaClient, disconnectDatabase } = require('../src/config/prisma');

const runId = `db-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
const testEmail = `db-user-${runId}@krikbuzz.test`;
const testPassword = 'DbVerifyPassword123';
const testMatchId = `db-match-${runId}`;

let prisma;
let createdUserId;

before(() => {
  prisma = getPrismaClient();
  assert.ok(prisma, 'Prisma client must be initialized (check DATABASE_URL)');
});

after(async () => {
  if (prisma) {
    await prisma.match.deleteMany({
      where: { id: testMatchId },
    });
    await prisma.user.deleteMany({
      where: { email: testEmail },
    });
  }
  await disconnectDatabase();
});

describe('Seeded Demo Match Records', () => {
  it('Verifies demo match, initial MatchState, and initial Innings exist in PostgreSQL', async () => {
    const demoMatch = await prisma.match.findUnique({
      where: { id: 'demo' },
      include: {
        state: true,
        innings: {
          orderBy: { inningsNumber: 'asc' },
        },
      },
    });

    assert.ok(demoMatch, 'Match with id "demo" must exist');
    assert.equal(demoMatch.id, 'demo');
    assert.ok(demoMatch.state, 'Initial MatchState for "demo" must exist');
    assert.equal(demoMatch.state.matchId, 'demo');
    assert.ok(demoMatch.state.innings >= 1);
    assert.equal(demoMatch.state.innings, demoMatch.currentInnings);
    assert.ok(
      demoMatch.innings.length >= 1,
      'Initial Innings for "demo" must exist'
    );
    assert.equal(demoMatch.innings[0].inningsNumber, 1);
  });
});

describe('User Persistence & Password Hashing', () => {
  it('Persists user record and stores password as a valid bcrypt hash', async () => {
    const result = await authService.signup({
      name: 'DB Verify User',
      email: testEmail,
      password: testPassword,
    });

    createdUserId = result.user.id;
    assert.equal(result.user.email, testEmail);
    assert.equal(result.user.role, 'FAN');

    const storedUser = await prisma.user.findUnique({
      where: { id: createdUserId },
    });
    assert.ok(storedUser);
    assert.equal(storedUser.email, testEmail);
    assert.notEqual(storedUser.passwordHash, testPassword);
    assert.match(storedUser.passwordHash, /^\$2[aby]\$\d{2}\$/);
    assert.equal(storedUser.passwordHash.length, 60);
    assert.equal(
      await bcrypt.compare(testPassword, storedUser.passwordHash),
      true
    );
  });

  it('Rejects duplicate email insertion with Prisma unique constraint P2002', async () => {
    await assert.rejects(
      () =>
        prisma.user.create({
          data: {
            name: 'Duplicate Email User',
            email: testEmail,
            passwordHash: 'placeholder-hash',
            role: 'FAN',
          },
        }),
      (err) => {
        assert.equal(err.code, 'P2002');
        return true;
      }
    );
  });
});

describe('Foreign Keys, Unique Constraints, and Relationships', () => {
  it('Rejects invalid foreign key when inserting Ball or Prediction', async () => {
    await assert.rejects(
      () =>
        prisma.ball.create({
          data: {
            matchId: `missing-match-${runId}`,
            innings: 1,
            seq: 1,
            overNumber: 0,
            delivery: 1,
            totalRuns: 1,
          },
        }),
      (err) => {
        assert.equal(err.code, 'P2003');
        return true;
      }
    );

    await assert.rejects(
      () =>
        prisma.prediction.create({
          data: {
            userId: `missing-user-${runId}`,
            matchId: 'demo',
            innings: 1,
            over: 1,
            bucket: '6-10',
          },
        }),
      (err) => {
        assert.equal(err.code, 'P2003');
        return true;
      }
    );
  });

  it('Supports Match-to-Ball relationship and rejects duplicate matchId + seq (P2002)', async () => {
    await prisma.match.create({
      data: {
        id: testMatchId,
        title: 'DB Verification Test Match',
        status: 'LIVE',
        currentInnings: 1,
        state: {
          create: {
            innings: 1,
            totalRuns: 4,
            wickets: 0,
            legalBalls: 1,
            runRate: 24.0,
          },
        },
      },
    });

    const ball1 = await prisma.ball.create({
      data: {
        matchId: testMatchId,
        innings: 1,
        seq: 1,
        overNumber: 0,
        delivery: 1,
        batterRuns: 4,
        extras: 0,
        totalRuns: 4,
        legal: true,
        wicket: false,
      },
    });

    await assert.rejects(
      () =>
        prisma.ball.create({
          data: {
            matchId: testMatchId,
            innings: 1,
            seq: 1,
            overNumber: 0,
            delivery: 2,
            batterRuns: 1,
            extras: 0,
            totalRuns: 1,
            legal: true,
            wicket: false,
          },
        }),
      (err) => {
        assert.equal(err.code, 'P2002');
        return true;
      }
    );

    const matchWithBalls = await prisma.match.findUnique({
      where: { id: testMatchId },
      include: {
        state: true,
        balls: { orderBy: { seq: 'asc' } },
      },
    });

    assert.ok(matchWithBalls);
    assert.equal(matchWithBalls.balls.length, 1);
    assert.equal(matchWithBalls.balls[0].id, ball1.id);
    assert.equal(matchWithBalls.state.totalRuns, 4);

    const ballWithMatch = await prisma.ball.findUnique({
      where: { id: ball1.id },
      include: { match: true },
    });
    assert.equal(ballWithMatch.match.id, testMatchId);
  });

  it('Supports User-to-Prediction relationship and rejects duplicate prediction for same over (P2002)', async () => {
    const prediction = await prisma.prediction.create({
      data: {
        userId: createdUserId,
        matchId: testMatchId,
        innings: 1,
        over: 1,
        bucket: '6-10',
        points: 0,
      },
    });

    await assert.rejects(
      () =>
        prisma.prediction.create({
          data: {
            userId: createdUserId,
            matchId: testMatchId,
            innings: 1,
            over: 1,
            bucket: '11+',
            points: 0,
          },
        }),
      (err) => {
        assert.equal(err.code, 'P2002');
        return true;
      }
    );

    const userWithPredictions = await prisma.user.findUnique({
      where: { id: createdUserId },
      include: { predictions: true },
    });
    assert.equal(userWithPredictions.predictions.length, 1);
    assert.equal(userWithPredictions.predictions[0].id, prediction.id);

    const predictionWithRelations = await prisma.prediction.findUnique({
      where: { id: prediction.id },
      include: { user: true, match: true },
    });
    assert.equal(predictionWithRelations.user.email, testEmail);
    assert.equal(predictionWithRelations.match.id, testMatchId);
  });

  it('Prevents duplicate AICommentary per ball (P2002) and cascades deletes when Match is removed', async () => {
    const ball = await prisma.ball.findFirst({
      where: { matchId: testMatchId, seq: 1 },
    });

    await prisma.aICommentary.create({
      data: {
        ballId: ball.id,
        content: 'Crisp boundary through extra cover.',
        status: 'READY',
      },
    });

    await assert.rejects(
      () =>
        prisma.aICommentary.create({
          data: {
            ballId: ball.id,
            content: 'Duplicate commentary attempt.',
            status: 'READY',
          },
        }),
      (err) => {
        assert.equal(err.code, 'P2002');
        return true;
      }
    );

    // Deleting the temporary match must cascade to MatchState, Ball, AICommentary, and Prediction.
    await prisma.match.delete({ where: { id: testMatchId } });

    const remainingState = await prisma.matchState.findUnique({
      where: { matchId: testMatchId },
    });
    const remainingBalls = await prisma.ball.findMany({
      where: { matchId: testMatchId },
    });
    const remainingPredictions = await prisma.prediction.findMany({
      where: { matchId: testMatchId },
    });
    const remainingCommentary = await prisma.aICommentary.findUnique({
      where: { ballId: ball.id },
    });

    assert.equal(remainingState, null);
    assert.equal(remainingBalls.length, 0);
    assert.equal(remainingPredictions.length, 0);
    assert.equal(remainingCommentary, null);
  });
});
