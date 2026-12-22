const { after, before, describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { getPrismaClient, disconnectDatabase } = require('../src/config/prisma');
const {
  EXTRA_TYPES,
  isLegalDelivery,
  calculateDeliveryTotal,
  calculateOvers,
  calculateRunRate,
  normalizeDelivery,
  updateScore,
  applyDeliveryInTransaction,
  recordDelivery,
  startNextInnings,
} = require('../src/services/scoringService');

const runId = `score-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
const createdMatchIds = [];

let prisma;

async function createTempMatch(suffix, overrides = {}) {
  const id = `${runId}-${suffix}`;
  createdMatchIds.push(id);

  await prisma.match.create({
    data: {
      id,
      title: `Scoring Test Match ${suffix}`,
      status: overrides.status || 'LIVE',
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

before(() => {
  prisma = getPrismaClient();
  assert.ok(prisma, 'Prisma client must be initialized (check DATABASE_URL)');
});

after(async () => {
  if (prisma && createdMatchIds.length > 0) {
    await prisma.match.deleteMany({
      where: { id: { in: createdMatchIds } },
    });
  }
  await disconnectDatabase();
});

describe('Cricket Scoring Pure Rules (Unit Tests)', () => {
  it('1. Dot ball: 0 runs, 0 extras, legal=true', () => {
    const d = normalizeDelivery({ batterRuns: 0 });
    assert.deepEqual(d, {
      batterRuns: 0,
      extras: 0,
      extraType: null,
      totalRuns: 0,
      legal: true,
      wicket: false,
      wicketType: null,
    });
    assert.equal(calculateDeliveryTotal(d), 0);
    assert.equal(isLegalDelivery(d), true);
  });

  it('2. Single: 1 batter run, 0 extras, legal=true', () => {
    const d = normalizeDelivery({ batterRuns: 1 });
    assert.equal(d.batterRuns, 1);
    assert.equal(d.extras, 0);
    assert.equal(d.totalRuns, 1);
    assert.equal(d.legal, true);
  });

  it('3. Four: 4 batter runs, 0 extras, legal=true', () => {
    const d = normalizeDelivery({ batterRuns: 4 });
    assert.equal(d.batterRuns, 4);
    assert.equal(d.extras, 0);
    assert.equal(d.totalRuns, 4);
    assert.equal(d.legal, true);
  });

  it('4. Six: 6 batter runs, 0 extras, legal=true', () => {
    const d = normalizeDelivery({ batterRuns: 6 });
    assert.equal(d.batterRuns, 6);
    assert.equal(d.extras, 0);
    assert.equal(d.totalRuns, 6);
    assert.equal(d.legal, true);
  });

  it('5. Wide: at least 1 extra, legal=false, rejects batterRuns > 0', () => {
    const d = normalizeDelivery({ extraType: EXTRA_TYPES.WIDE });
    assert.equal(d.batterRuns, 0);
    assert.equal(d.extras, 1);
    assert.equal(d.extraType, 'WIDE');
    assert.equal(d.totalRuns, 1);
    assert.equal(d.legal, false);

    const wideBoundary = normalizeDelivery({
      extraType: EXTRA_TYPES.WIDE,
      extras: 5,
    });
    assert.equal(wideBoundary.batterRuns, 0);
    assert.equal(wideBoundary.extras, 5);
    assert.equal(wideBoundary.totalRuns, 5);
    assert.equal(wideBoundary.legal, false);

    assert.throws(
      () => normalizeDelivery({ extraType: EXTRA_TYPES.WIDE, batterRuns: 2 }),
      /batterRuns must be 0 on a WIDE/i
    );
    assert.throws(
      () => normalizeDelivery({ extraType: EXTRA_TYPES.WIDE, extras: 0 }),
      /at least 1 extra/i
    );
  });

  it('6. No-ball: at least 1 extra, legal=false, supports batter runs separately', () => {
    const plainNb = normalizeDelivery({ extraType: EXTRA_TYPES.NO_BALL });
    assert.equal(plainNb.batterRuns, 0);
    assert.equal(plainNb.extras, 1);
    assert.equal(plainNb.extraType, 'NO_BALL');
    assert.equal(plainNb.totalRuns, 1);
    assert.equal(plainNb.legal, false);

    const nbFour = normalizeDelivery({
      extraType: EXTRA_TYPES.NO_BALL,
      batterRuns: 4,
    });
    assert.equal(nbFour.batterRuns, 4);
    assert.equal(nbFour.extras, 1);
    assert.equal(nbFour.totalRuns, 5);
    assert.equal(nbFour.legal, false);

    assert.throws(
      () => normalizeDelivery({ extraType: EXTRA_TYPES.NO_BALL, extras: 0 }),
      /at least 1 extra/i
    );
  });

  it('7. Bye: extras only, legal=true, rejects batterRuns > 0', () => {
    const d = normalizeDelivery({ extraType: EXTRA_TYPES.BYE, extras: 2 });
    assert.equal(d.batterRuns, 0);
    assert.equal(d.extras, 2);
    assert.equal(d.extraType, 'BYE');
    assert.equal(d.totalRuns, 2);
    assert.equal(d.legal, true);

    assert.throws(
      () => normalizeDelivery({ extraType: EXTRA_TYPES.BYE, batterRuns: 1 }),
      /batterRuns must be 0 on a BYE/i
    );
  });

  it('8. Leg bye: extras only, legal=true, rejects batterRuns > 0', () => {
    const d = normalizeDelivery({ extraType: EXTRA_TYPES.LEG_BYE, extras: 1 });
    assert.equal(d.batterRuns, 0);
    assert.equal(d.extras, 1);
    assert.equal(d.extraType, 'LEG_BYE');
    assert.equal(d.totalRuns, 1);
    assert.equal(d.legal, true);

    assert.throws(
      () =>
        normalizeDelivery({ extraType: EXTRA_TYPES.LEG_BYE, batterRuns: 1 }),
      /batterRuns must be 0 on a LEG_BYE/i
    );
  });

  it('9. Wicket: does not automatically mark delivery illegal', () => {
    const normalWicket = normalizeDelivery({
      wicket: true,
      wicketType: 'bowled',
    });
    assert.equal(normalWicket.wicket, true);
    assert.equal(normalWicket.wicketType, 'BOWLED');
    assert.equal(normalWicket.legal, true);
    assert.equal(normalWicket.totalRuns, 0);

    const stumpedOnWide = normalizeDelivery({
      extraType: EXTRA_TYPES.WIDE,
      wicket: true,
      wicketType: 'STUMPED',
    });
    assert.equal(stumpedOnWide.wicket, true);
    assert.equal(stumpedOnWide.legal, false);
    assert.equal(stumpedOnWide.totalRuns, 1);

    assert.throws(
      () => normalizeDelivery({ wicket: false, wicketType: 'BOWLED' }),
      /wicketType cannot be set/i
    );
  });

  it('10 & 11. Six legal deliveries complete 1.0 over; wide adds extra ball without advancing over', () => {
    let state = { innings: 1, totalRuns: 0, wickets: 0, legalBalls: 0 };

    // 5 legal dot balls
    for (let i = 0; i < 5; i += 1) {
      state = updateScore(state, normalizeDelivery({ batterRuns: 0 }));
      assert.equal(state.overCompleted, false);
    }
    assert.equal(state.legalBalls, 5);
    assert.equal(state.overs, '0.5');

    // Wide does not advance legalBalls or complete the over
    state = updateScore(state, normalizeDelivery({ extraType: 'WIDE' }));
    assert.equal(state.legalBalls, 5);
    assert.equal(state.overs, '0.5');
    assert.equal(state.totalRuns, 1);
    assert.equal(state.overCompleted, false);

    // 6th legal ball completes 1.0 over
    state = updateScore(state, normalizeDelivery({ batterRuns: 2 }));
    assert.equal(state.legalBalls, 6);
    assert.equal(state.overs, '1.0');
    assert.equal(state.totalRuns, 3);
    assert.equal(state.overCompleted, true);
  });

  it('12. Run-rate calculation uses actual legal balls / 6 (not display overs)', () => {
    assert.equal(calculateOvers(0), '0.0');
    assert.equal(calculateOvers(4), '0.4');
    assert.equal(calculateOvers(6), '1.0');
    assert.equal(calculateOvers(7), '1.1');

    assert.equal(calculateRunRate(0, 0), 0);
    assert.equal(calculateRunRate(10, 4), 15);
    assert.equal(calculateRunRate(7, 4), 10.5);
    assert.equal(calculateRunRate(14, 6), 14);
  });
});

describe('Cricket Scoring Transactional Engine (PostgreSQL + Prisma)', () => {
  it('Executes sequence [1, 4, wide, 0, 6, wicket, 2] -> 14 runs, 1 wicket, 6 legal balls, 1.0 overs', async () => {
    const matchId = await createTempMatch('sequence');

    const deliveries = [
      { batterRuns: 1 },
      { batterRuns: 4 },
      { extraType: 'WIDE' },
      { batterRuns: 0 },
      { batterRuns: 6 },
      { wicket: true, wicketType: 'CAUGHT' },
      { batterRuns: 2 },
    ];

    let lastResult;
    for (const input of deliveries) {
      lastResult = await recordDelivery(matchId, input);
    }

    assert.equal(lastResult.state.totalRuns, 14);
    assert.equal(lastResult.state.wickets, 1);
    assert.equal(lastResult.state.legalBalls, 6);
    assert.equal(lastResult.state.overs, '1.0');
    assert.equal(lastResult.state.runRate, 14);
    assert.equal(lastResult.events.overCompleted, true);
    assert.equal(lastResult.events.inningsCompleted, false);

    const savedBalls = await prisma.ball.findMany({
      where: { matchId },
      orderBy: { seq: 'asc' },
    });

    assert.equal(savedBalls.length, 7);
    assert.deepEqual(
      savedBalls.map((b) => ({
        seq: b.seq,
        overNumber: b.overNumber,
        delivery: b.delivery,
        batterRuns: b.batterRuns,
        extras: b.extras,
        extraType: b.extraType,
        totalRuns: b.totalRuns,
        legal: b.legal,
        wicket: b.wicket,
        wicketType: b.wicketType,
        innings: b.innings,
      })),
      [
        {
          seq: 1,
          overNumber: 0,
          delivery: 1,
          batterRuns: 1,
          extras: 0,
          extraType: null,
          totalRuns: 1,
          legal: true,
          wicket: false,
          wicketType: null,
          innings: 1,
        },
        {
          seq: 2,
          overNumber: 0,
          delivery: 2,
          batterRuns: 4,
          extras: 0,
          extraType: null,
          totalRuns: 4,
          legal: true,
          wicket: false,
          wicketType: null,
          innings: 1,
        },
        {
          seq: 3,
          overNumber: 0,
          delivery: 2,
          batterRuns: 0,
          extras: 1,
          extraType: 'WIDE',
          totalRuns: 1,
          legal: false,
          wicket: false,
          wicketType: null,
          innings: 1,
        },
        {
          seq: 4,
          overNumber: 0,
          delivery: 3,
          batterRuns: 0,
          extras: 0,
          extraType: null,
          totalRuns: 0,
          legal: true,
          wicket: false,
          wicketType: null,
          innings: 1,
        },
        {
          seq: 5,
          overNumber: 0,
          delivery: 4,
          batterRuns: 6,
          extras: 0,
          extraType: null,
          totalRuns: 6,
          legal: true,
          wicket: false,
          wicketType: null,
          innings: 1,
        },
        {
          seq: 6,
          overNumber: 0,
          delivery: 5,
          batterRuns: 0,
          extras: 0,
          extraType: null,
          totalRuns: 0,
          legal: true,
          wicket: true,
          wicketType: 'CAUGHT',
          innings: 1,
        },
        {
          seq: 7,
          overNumber: 0,
          delivery: 6,
          batterRuns: 2,
          extras: 0,
          extraType: null,
          totalRuns: 2,
          legal: true,
          wicket: false,
          wicketType: null,
          innings: 1,
        },
      ]
    );
  });

  it('13. Transaction rollback reverts both Ball insert and MatchState update on failure', async () => {
    const matchId = await createTempMatch('rollback');

    await recordDelivery(matchId, { batterRuns: 4 });

    await assert.rejects(
      () =>
        prisma.$transaction(async (tx) => {
          const inner = await applyDeliveryInTransaction(tx, matchId, {
            batterRuns: 6,
            wicket: true,
          });
          assert.equal(inner.state.totalRuns, 10);
          assert.equal(inner.ball.seq, 2);
          throw new Error('Simulated post-write failure');
        }),
      /Simulated post-write failure/
    );

    const stateAfterRollback = await prisma.matchState.findUnique({
      where: { matchId },
    });
    const ballsAfterRollback = await prisma.ball.findMany({
      where: { matchId },
      orderBy: { seq: 'asc' },
    });

    assert.equal(stateAfterRollback.totalRuns, 4);
    assert.equal(stateAfterRollback.wickets, 0);
    assert.equal(stateAfterRollback.legalBalls, 1);
    assert.equal(ballsAfterRollback.length, 1);
    assert.equal(ballsAfterRollback[0].seq, 1);
  });

  it('Allocates unique monotonic seq numbers safely under concurrent writes', async () => {
    const matchId = await createTempMatch('concurrent');

    const results = await Promise.all([
      recordDelivery(matchId, { batterRuns: 1 }),
      recordDelivery(matchId, { batterRuns: 2 }),
      recordDelivery(matchId, { extraType: 'NO_BALL', batterRuns: 4 }),
      recordDelivery(matchId, { batterRuns: 6 }),
    ]);

    const seqs = results.map((r) => r.ball.seq).sort((a, b) => a - b);
    assert.deepEqual(seqs, [1, 2, 3, 4]);

    const finalState = await prisma.matchState.findUnique({
      where: { matchId },
    });
    assert.equal(finalState.totalRuns, 14);
    assert.equal(finalState.legalBalls, 3);
  });

  it('Handles innings completion on maxOvers / all-out and transitions cleanly to innings 2', async () => {
    const matchId = await createTempMatch('innings-transition');

    // Complete 1-over innings using maxOvers: 1 option
    for (let i = 0; i < 5; i += 1) {
      await recordDelivery(matchId, { batterRuns: 1 }, { maxOvers: 1 });
    }
    const endInnings1 = await recordDelivery(
      matchId,
      { batterRuns: 4 },
      { maxOvers: 1 }
    );

    assert.equal(endInnings1.events.overCompleted, true);
    assert.equal(endInnings1.events.inningsCompleted, true);
    assert.equal(endInnings1.events.matchCompleted, false);
    assert.equal(endInnings1.match.status, 'INNINGS_BREAK');

    // Cannot record deliveries during INNINGS_BREAK
    await assert.rejects(
      () => recordDelivery(matchId, { batterRuns: 1 }, { maxOvers: 1 }),
      (err) => {
        assert.equal(err.statusCode, 409);
        return true;
      }
    );

    // Start innings 2 (automatically swaps India & Australia)
    const innings2 = await startNextInnings(matchId);
    assert.equal(innings2.match.currentInnings, 2);
    assert.equal(innings2.match.status, 'LIVE');
    assert.equal(innings2.state.innings, 2);
    assert.equal(innings2.state.totalRuns, 0);
    assert.equal(innings2.state.overs, '0.0');
    assert.equal(innings2.innings.battingTeam, 'Australia');
    assert.equal(innings2.innings.bowlingTeam, 'India');

    // All-out (10 wickets) completes match in final innings
    for (let w = 0; w < 9; w += 1) {
      await recordDelivery(matchId, { wicket: true, wicketType: 'BOWLED' });
    }
    const matchEnd = await recordDelivery(matchId, {
      wicket: true,
      wicketType: 'LBW',
    });
    assert.equal(matchEnd.state.wickets, 10);
    assert.equal(matchEnd.events.inningsCompleted, true);
    assert.equal(matchEnd.events.matchCompleted, true);
    assert.equal(matchEnd.match.status, 'COMPLETED');
  });
});
