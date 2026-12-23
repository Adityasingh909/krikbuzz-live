const AppError = require('../utils/AppError');
const { requirePrismaClient } = require('../config/prisma');

const PREDICTION_BUCKETS = Object.freeze(['0-5', '6-10', '11+']);
const BUCKET_INDEX = Object.freeze({
  '0-5': 0,
  '6-10': 1,
  '11+': 2,
});

const POINTS_EXACT = 10;
const POINTS_ADJACENT = 3;
const POINTS_MISS = 0;

const DEFAULT_MAX_INNINGS = 2;
const DEFAULT_MAX_OVERS = 20;

/**
 * Converts a 1-based cricket over number (1..20) to 0-indexed Ball.overNumber (0..19).
 */
function toBallOverNumber(over, maxOvers = DEFAULT_MAX_OVERS) {
  if (!Number.isInteger(over) || over < 1 || over > maxOvers) {
    throw new AppError(
      `Over must be an integer between 1 and ${maxOvers}`,
      400
    );
  }
  return over - 1;
}

/**
 * Converts a 0-indexed Ball.overNumber (0..19) to a 1-based cricket over number (1..20).
 */
function fromBallOverNumber(overNumber) {
  if (!Number.isInteger(overNumber) || overNumber < 0) {
    throw new AppError('overNumber must be a non-negative integer', 400);
  }
  return overNumber + 1;
}

function validateBucket(bucket) {
  if (typeof bucket !== 'string') {
    throw new AppError(
      `Invalid prediction bucket. Allowed: ${PREDICTION_BUCKETS.join(', ')}`,
      400
    );
  }
  const trimmed = bucket.trim();
  if (!(trimmed in BUCKET_INDEX)) {
    throw new AppError(
      `Invalid prediction bucket "${bucket}". Allowed: ${PREDICTION_BUCKETS.join(', ')}`,
      400
    );
  }
  return trimmed;
}

/**
 * Maps total runs conceded/scored in a completed over to a prediction bucket.
 */
function runsToBucket(totalRuns) {
  if (!Number.isInteger(totalRuns) || totalRuns < 0) {
    throw new AppError('totalRuns must be a non-negative integer', 400);
  }
  if (totalRuns <= 5) {
    return '0-5';
  }
  if (totalRuns <= 10) {
    return '6-10';
  }
  return '11+';
}

/**
 * Deterministic scoring: exact bucket = 10 pts, adjacent bucket = 3 pts, otherwise 0.
 */
function calculatePredictionPoints(predictedBucket, actualRunsOrBucket) {
  const validPredicted = validateBucket(predictedBucket);
  const actualBucket =
    typeof actualRunsOrBucket === 'number'
      ? runsToBucket(actualRunsOrBucket)
      : validateBucket(actualRunsOrBucket);

  const distance = Math.abs(
    BUCKET_INDEX[validPredicted] - BUCKET_INDEX[actualBucket]
  );

  if (distance === 0) {
    return POINTS_EXACT;
  }
  if (distance === 1) {
    return POINTS_ADJACENT;
  }
  return POINTS_MISS;
}

/**
 * Submits a fan prediction inside a row-locked PostgreSQL transaction aligned
 * with `scoringService` (`Match FOR UPDATE` -> `MatchState FOR UPDATE`), ensuring
 * predictions lock atomically as soon as the target over's first delivery commits.
 */
async function submitPrediction({
  userId,
  matchId,
  innings,
  over,
  bucket,
  maxInnings = DEFAULT_MAX_INNINGS,
  maxOvers = DEFAULT_MAX_OVERS,
}) {
  if (!userId || typeof userId !== 'string') {
    throw new AppError('Authenticated user ID is required', 401);
  }
  if (!Number.isInteger(innings) || innings < 1 || innings > maxInnings) {
    throw new AppError(
      `Innings must be an integer between 1 and ${maxInnings}`,
      400
    );
  }

  const targetOverNumber = toBallOverNumber(over, maxOvers);
  const validBucket = validateBucket(bucket);
  const prisma = requirePrismaClient();

  try {
    return await prisma.$transaction(async (tx) => {
      const lockedMatches = await tx.$queryRaw`
        SELECT id, status, "currentInnings"
        FROM "Match"
        WHERE id = ${matchId}
        FOR UPDATE
      `;

      if (lockedMatches.length === 0) {
        throw new AppError(`Match "${matchId}" not found`, 404);
      }

      const match = lockedMatches[0];
      if (match.status === 'COMPLETED') {
        throw new AppError(
          `Match "${matchId}" is already completed; predictions are closed`,
          409
        );
      }

      const lockedStates = await tx.$queryRaw`
        SELECT "matchId", innings, "legalBalls"
        FROM "MatchState"
        WHERE "matchId" = ${matchId}
        FOR UPDATE
      `;

      if (lockedStates.length === 0) {
        throw new AppError(`MatchState for "${matchId}" is not initialized`, 409);
      }

      const currentState = lockedStates[0];
      if (innings < match.currentInnings || innings < currentState.innings) {
        throw new AppError(
          `Innings ${innings} of match "${matchId}" is already completed`,
          409
        );
      }

      const inningsRow = await tx.innings.findUnique({
        where: {
          matchId_inningsNumber: {
            matchId,
            inningsNumber: innings,
          },
        },
        select: { status: true },
      });

      if (inningsRow && inningsRow.status === 'COMPLETED') {
        throw new AppError(
          `Innings ${innings} of match "${matchId}" is already completed`,
          409
        );
      }

      if (innings === match.currentInnings && match.status === 'INNINGS_BREAK') {
        throw new AppError(
          `Innings ${innings} of match "${matchId}" is already completed`,
          409
        );
      }

      // Lock once the active innings legal balls have passed into target over or any
      // delivery (legal or wide/no-ball) for targetOverNumber+ exists in PostgreSQL.
      if (
        currentState.innings === innings &&
        Math.floor(currentState.legalBalls / 6) > targetOverNumber
      ) {
        throw new AppError(
          `Over ${over} of innings ${innings} has already completed; predictions are locked`,
          409
        );
      }

      const startedDelivery = await tx.ball.findFirst({
        where: {
          matchId,
          innings,
          overNumber: { gte: targetOverNumber },
        },
        select: { id: true, overNumber: true },
      });

      if (startedDelivery) {
        throw new AppError(
          `Over ${over} of innings ${innings} has already started; predictions are locked`,
          409
        );
      }

      const existingPrediction = await tx.prediction.findUnique({
        where: {
          userId_matchId_innings_over: {
            userId,
            matchId,
            innings,
            over,
          },
        },
        select: { id: true },
      });

      if (existingPrediction) {
        throw new AppError(
          `Prediction already submitted for innings ${innings}, over ${over}`,
          409
        );
      }

      return tx.prediction.create({
        data: {
          userId,
          matchId,
          innings,
          over,
          bucket: validBucket,
          points: 0,
          scoredAt: null,
        },
      });
    });
  } catch (error) {
    if (error && error.code === 'P2002') {
      throw new AppError(
        `Prediction already submitted for innings ${innings}, over ${over}`,
        409
      );
    }
    throw error;
  }
}

/**
 * Scores all unscored predictions for a completed over inside an active transaction (`tx`).
 * Idempotent: rows with `scoredAt !== null` are never modified or awarded points twice.
 */
async function scoreCompletedOverInTransaction(
  tx,
  { matchId, innings, over, maxInnings = DEFAULT_MAX_INNINGS, maxOvers = DEFAULT_MAX_OVERS }
) {
  if (!Number.isInteger(innings) || innings < 1 || innings > maxInnings) {
    throw new AppError(
      `Innings must be an integer between 1 and ${maxInnings}`,
      400
    );
  }
  const targetOverNumber = toBallOverNumber(over, maxOvers);

  const ballsInOver = await tx.ball.findMany({
    where: {
      matchId,
      innings,
      overNumber: targetOverNumber,
    },
    select: {
      totalRuns: true,
      legal: true,
    },
    orderBy: { seq: 'asc' },
  });

  const legalBallsCount = ballsInOver.reduce(
    (count, ball) => count + (ball.legal ? 1 : 0),
    0
  );

  if (legalBallsCount < 6) {
    throw new AppError(
      `Over ${over} of innings ${innings} in match "${matchId}" is not completed yet`,
      409
    );
  }

  const actualRuns = ballsInOver.reduce((sum, ball) => sum + ball.totalRuns, 0);
  const actualBucket = runsToBucket(actualRuns);

  const pendingPredictions = await tx.$queryRaw`
    SELECT id, bucket
    FROM "Prediction"
    WHERE "matchId" = ${matchId}
      AND innings = ${innings}
      AND "over" = ${over}
      AND "scoredAt" IS NULL
    FOR UPDATE
  `;

  if (pendingPredictions.length === 0) {
    return {
      matchId,
      innings,
      over,
      actualRuns,
      actualBucket,
      scoredCount: 0,
      alreadyScored: true,
    };
  }

  const distinctBuckets = Array.from(
    new Set(pendingPredictions.map((item) => item.bucket))
  );
  const scoredAt = new Date();
  let scoredCount = 0;

  for (const predictedBucket of distinctBuckets) {
    const points = calculatePredictionPoints(predictedBucket, actualBucket);
    const updated = await tx.prediction.updateMany({
      where: {
        matchId,
        innings,
        over,
        bucket: predictedBucket,
        scoredAt: null,
      },
      data: {
        points,
        scoredAt,
      },
    });
    scoredCount += updated.count;
  }

  return {
    matchId,
    innings,
    over,
    actualRuns,
    actualBucket,
    scoredCount,
    alreadyScored: false,
  };
}

/**
 * Standalone transactional wrapper to score (or safely reprocess) a completed over.
 */
async function scoreOverPredictions(matchId, innings, over) {
  const prisma = requirePrismaClient();

  return prisma.$transaction(async (tx) => {
    const lockedMatches = await tx.$queryRaw`
      SELECT id
      FROM "Match"
      WHERE id = ${matchId}
      FOR UPDATE
    `;

    if (lockedMatches.length === 0) {
      throw new AppError(`Match "${matchId}" not found`, 404);
    }

    return scoreCompletedOverInTransaction(tx, { matchId, innings, over });
  });
}

/**
 * Lists all predictions submitted by a single user for a specific match, ordered chronologically.
 */
async function getUserMatchPredictions({ userId, matchId }) {
  const prisma = requirePrismaClient();

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(`Match "${matchId}" not found`, 404);
  }

  const predictions = await prisma.prediction.findMany({
    where: {
      matchId,
      userId,
    },
    orderBy: [{ innings: 'asc' }, { over: 'asc' }],
  });

  const scoredPredictions = predictions.filter((p) => p.scoredAt !== null);
  let overRunsMap = new Map();

  if (scoredPredictions.length > 0) {
    const overTotals = await prisma.$queryRaw`
      SELECT
        innings,
        "overNumber",
        COALESCE(SUM("totalRuns"), 0)::int AS "actualRuns"
      FROM "Ball"
      WHERE "matchId" = ${matchId}
      GROUP BY innings, "overNumber"
    `;
    overRunsMap = new Map(
      overTotals.map((row) => [
        `${row.innings}:${row.overNumber + 1}`,
        row.actualRuns,
      ])
    );
  }

  return {
    matchId,
    predictions: predictions.map((pred) => {
      if (pred.scoredAt === null) {
        return {
          ...pred,
          actualRuns: null,
          actualBucket: null,
        };
      }
      const actualRuns = overRunsMap.get(`${pred.innings}:${pred.over}`);
      return {
        ...pred,
        actualRuns: typeof actualRuns === 'number' ? actualRuns : null,
        actualBucket:
          typeof actualRuns === 'number' ? runsToBucket(actualRuns) : null,
      };
    }),
  };
}

/**
 * Aggregates public prediction leaderboard standings for a match, sorted deterministically.
 */
async function getMatchLeaderboard(matchId) {
  const prisma = requirePrismaClient();

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(`Match "${matchId}" not found`, 404);
  }

  const rows = await prisma.$queryRaw`
    SELECT
      p."userId" AS "userId",
      u.name AS "displayName",
      COALESCE(SUM(p.points), 0)::int AS "totalPoints",
      COUNT(*) FILTER (WHERE p."scoredAt" IS NOT NULL AND p.points = ${POINTS_EXACT})::int AS "correctPredictions",
      COUNT(*)::int AS "totalPredictions"
    FROM "Prediction" p
    INNER JOIN "User" u ON u.id = p."userId"
    WHERE p."matchId" = ${matchId}
    GROUP BY p."userId", u.name
    ORDER BY
      "totalPoints" DESC,
      "correctPredictions" DESC,
      "totalPredictions" ASC,
      u.name ASC,
      p."userId" ASC
  `;

  return {
    matchId,
    leaderboard: rows.map((entry, idx) => ({
      rank: idx + 1,
      userId: entry.userId,
      displayName: entry.displayName,
      totalPoints: entry.totalPoints,
      correctPredictions: entry.correctPredictions,
      totalPredictions: entry.totalPredictions,
    })),
  };
}

module.exports = {
  PREDICTION_BUCKETS,
  BUCKET_INDEX,
  POINTS_EXACT,
  POINTS_ADJACENT,
  POINTS_MISS,
  toBallOverNumber,
  fromBallOverNumber,
  validateBucket,
  runsToBucket,
  calculatePredictionPoints,
  submitPrediction,
  scoreCompletedOverInTransaction,
  scoreOverPredictions,
  getUserMatchPredictions,
  getMatchLeaderboard,
};
