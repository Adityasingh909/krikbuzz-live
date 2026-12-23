const AppError = require('../utils/AppError');
const { requirePrismaClient } = require('../config/prisma');
const {
  fromBallOverNumber,
  scoreCompletedOverInTransaction,
} = require('./predictionService');
const {
  enqueueCommentaryJobInTransaction,
} = require('../ai/commentaryWorker');

const EXTRA_TYPES = Object.freeze({
  WIDE: 'WIDE',
  NO_BALL: 'NO_BALL',
  BYE: 'BYE',
  LEG_BYE: 'LEG_BYE',
});

const VALID_EXTRA_TYPES = new Set(Object.values(EXTRA_TYPES));
const DEFAULT_MAX_OVERS = 20;
const DEFAULT_MAX_WICKETS = 10;
const DEFAULT_MAX_INNINGS = 2;

function isNonNegativeInt(value) {
  return Number.isInteger(value) && value >= 0;
}

function normalizeOptionalPlayerName(rawValue, fieldName) {
  if (rawValue === undefined || rawValue === null) {
    return null;
  }
  if (typeof rawValue !== 'string') {
    throw new AppError(`${fieldName} must be a string`, 400);
  }
  const trimmed = rawValue.trim();
  if (trimmed.length > 80) {
    throw new AppError(`${fieldName} cannot exceed 80 characters`, 400);
  }
  return trimmed || null;
}

/**
 * Checks whether a delivery counts as a legal ball toward the over.
 * Wides and no-balls are illegal deliveries; wickets on valid balls remain legal.
 */
function isLegalDelivery({ extraType = null } = {}) {
  return (
    extraType !== EXTRA_TYPES.WIDE && extraType !== EXTRA_TYPES.NO_BALL
  );
}

/**
 * Calculates total runs scored on a single delivery (batter runs + extras).
 */
function calculateDeliveryTotal({ batterRuns = 0, extras = 0 } = {}) {
  if (!isNonNegativeInt(batterRuns) || !isNonNegativeInt(extras)) {
    throw new AppError(
      'batterRuns and extras must be non-negative integers',
      400
    );
  }
  return batterRuns + extras;
}

/**
 * Formats total legal balls into cricket over notation (e.g., 6 -> "1.0", 7 -> "1.1").
 */
function calculateOvers(legalBalls) {
  if (!isNonNegativeInt(legalBalls)) {
    throw new AppError('legalBalls must be a non-negative integer', 400);
  }
  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  return `${completedOvers}.${ballsInCurrentOver}`;
}

/**
 * Calculates run rate as totalRuns / (legalBalls / 6), rounded to 2 decimal places.
 * Returns 0 when no legal balls have been bowled yet.
 */
function calculateRunRate(totalRuns, legalBalls) {
  if (!isNonNegativeInt(totalRuns) || !isNonNegativeInt(legalBalls)) {
    throw new AppError(
      'totalRuns and legalBalls must be non-negative integers',
      400
    );
  }
  if (legalBalls === 0) {
    return 0;
  }
  return Number(((totalRuns * 6) / legalBalls).toFixed(2));
}

/**
 * Validates and normalizes an incoming delivery payload into an unambiguous
 * canonical cricket delivery object.
 */
function normalizeDelivery(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new AppError('Delivery payload must be an object', 400);
  }

  const rawExtraType =
    input.extraType === undefined || input.extraType === null
      ? null
      : String(input.extraType).trim().toUpperCase();

  if (rawExtraType !== null && !VALID_EXTRA_TYPES.has(rawExtraType)) {
    throw new AppError(
      `Invalid extraType "${input.extraType}". Allowed: WIDE, NO_BALL, BYE, LEG_BYE`,
      400
    );
  }

  const batterRuns = input.batterRuns === undefined ? 0 : input.batterRuns;
  if (!isNonNegativeInt(batterRuns)) {
    throw new AppError('batterRuns must be a non-negative integer', 400);
  }

  let extras;
  if (input.extras === undefined) {
    extras = rawExtraType === null ? 0 : 1;
  } else {
    extras = input.extras;
    if (!isNonNegativeInt(extras)) {
      throw new AppError('extras must be a non-negative integer', 400);
    }
  }

  if (rawExtraType === null && extras > 0) {
    throw new AppError(
      'extras cannot be greater than 0 when extraType is null',
      400
    );
  }

  if (rawExtraType === EXTRA_TYPES.WIDE) {
    if (batterRuns > 0) {
      throw new AppError(
        'batterRuns must be 0 on a WIDE delivery; count all wide runs in extras',
        400
      );
    }
    if (extras < 1) {
      throw new AppError('WIDE delivery must include at least 1 extra', 400);
    }
  }

  if (rawExtraType === EXTRA_TYPES.NO_BALL && extras < 1) {
    throw new AppError('NO_BALL delivery must include at least 1 extra', 400);
  }

  if (
    rawExtraType === EXTRA_TYPES.BYE ||
    rawExtraType === EXTRA_TYPES.LEG_BYE
  ) {
    if (batterRuns > 0) {
      throw new AppError(
        `batterRuns must be 0 on a ${rawExtraType} delivery; count runs in extras`,
        400
      );
    }
    if (extras < 1) {
      throw new AppError(
        `${rawExtraType} delivery must include at least 1 extra`,
        400
      );
    }
  }

  const wicket = Boolean(input.wicket);
  let wicketType = null;
  if (input.wicketType !== undefined && input.wicketType !== null) {
    if (!wicket) {
      throw new AppError(
        'wicketType cannot be set when wicket is false',
        400
      );
    }
    const trimmedType = String(input.wicketType).trim().toUpperCase();
    wicketType = trimmedType || null;
  }

  const legal = isLegalDelivery({ extraType: rawExtraType });
  const totalRuns = calculateDeliveryTotal({ batterRuns, extras });

  return {
    batterRuns,
    extras,
    extraType: rawExtraType,
    totalRuns,
    legal,
    wicket,
    wicketType,
  };
}

/**
 * Computes (overNumber, delivery) for the current ball using 0-indexed overs
 * and 1..6 delivery slots for legal balls (illegal balls retain prior ball count in the over).
 */
function computeDeliveryCoordinates(previousLegalBalls, legal) {
  if (legal) {
    const updatedLegalBalls = previousLegalBalls + 1;
    return {
      overNumber: Math.floor((updatedLegalBalls - 1) / 6),
      delivery: ((updatedLegalBalls - 1) % 6) + 1,
    };
  }

  return {
    overNumber: Math.floor(previousLegalBalls / 6),
    delivery: previousLegalBalls % 6,
  };
}

/**
 * Pure scoreboard transition function: computes next MatchState fields and
 * over/innings boundary flags from current state and normalized delivery.
 */
function updateScore(currentState, normalizedDelivery, options = {}) {
  const maxOvers =
    options.maxOvers === undefined ? DEFAULT_MAX_OVERS : options.maxOvers;
  const maxWickets =
    options.maxWickets === undefined ? DEFAULT_MAX_WICKETS : options.maxWickets;

  const totalRuns = currentState.totalRuns + normalizedDelivery.totalRuns;
  const wickets = currentState.wickets + (normalizedDelivery.wicket ? 1 : 0);
  const legalBalls =
    currentState.legalBalls + (normalizedDelivery.legal ? 1 : 0);
  const runRate = calculateRunRate(totalRuns, legalBalls);
  const overs = calculateOvers(legalBalls);

  const overCompleted =
    normalizedDelivery.legal && legalBalls > 0 && legalBalls % 6 === 0;
  const allOut = wickets >= maxWickets;
  const oversCompleted = maxOvers !== null && legalBalls >= maxOvers * 6;
  const inningsCompleted = allOut || oversCompleted;

  return {
    innings: currentState.innings,
    totalRuns,
    wickets,
    legalBalls,
    overs,
    runRate,
    overCompleted,
    inningsCompleted,
  };
}

function formatMatchState(state) {
  if (!state) {
    return null;
  }
  return {
    ...state,
    overs: calculateOvers(state.legalBalls),
  };
}

/**
 * Applies a delivery within an active Prisma transaction (`tx`), locking the
 * Match and MatchState rows (`FOR UPDATE`) to guarantee concurrency-safe sequence allocation.
 */
async function applyDeliveryInTransaction(
  tx,
  matchId,
  deliveryInput,
  options = {}
) {
  const normalized = normalizeDelivery(deliveryInput);
  const batterName = normalizeOptionalPlayerName(
    deliveryInput.batterName,
    'batterName'
  );
  const bowlerName = normalizeOptionalPlayerName(
    deliveryInput.bowlerName,
    'bowlerName'
  );
  const maxInnings =
    options.maxInnings === undefined ? DEFAULT_MAX_INNINGS : options.maxInnings;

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
    throw new AppError(`Match "${matchId}" is already completed`, 409);
  }
  if (match.status === 'INNINGS_BREAK') {
    throw new AppError(
      `Match "${matchId}" is in an innings break; start the next innings first`,
      409
    );
  }

  const lockedStates = await tx.$queryRaw`
    SELECT "matchId", innings, "totalRuns", wickets, "legalBalls", "runRate"
    FROM "MatchState"
    WHERE "matchId" = ${matchId}
    FOR UPDATE
  `;

  if (lockedStates.length === 0) {
    throw new AppError(`MatchState for "${matchId}" is not initialized`, 409);
  }

  const currentState = lockedStates[0];
  const currentInningsRow = await tx.innings.findUnique({
    where: {
      matchId_inningsNumber: {
        matchId,
        inningsNumber: currentState.innings,
      },
    },
  });

  if (currentInningsRow && currentInningsRow.status === 'COMPLETED') {
    throw new AppError(
      `Innings ${currentState.innings} of match "${matchId}" is already completed`,
      409
    );
  }

  const maxSeqRows = await tx.$queryRaw`
    SELECT COALESCE(MAX(seq), 0)::int AS "maxSeq"
    FROM "Ball"
    WHERE "matchId" = ${matchId}
  `;
  const seq = maxSeqRows[0].maxSeq + 1;

  const { overNumber, delivery } = computeDeliveryCoordinates(
    currentState.legalBalls,
    normalized.legal
  );

  const nextScore = updateScore(currentState, normalized, options);

  const ball = await tx.ball.create({
    data: {
      matchId,
      innings: currentState.innings,
      seq,
      overNumber,
      delivery,
      batterName,
      bowlerName,
      batterRuns: normalized.batterRuns,
      extras: normalized.extras,
      extraType: normalized.extraType,
      totalRuns: normalized.totalRuns,
      legal: normalized.legal,
      wicket: normalized.wicket,
      wicketType: normalized.wicketType,
    },
  });

  const commentaryJob = await enqueueCommentaryJobInTransaction(tx, ball.id);

  const updatedState = await tx.matchState.update({
    where: { matchId },
    data: {
      totalRuns: nextScore.totalRuns,
      wickets: nextScore.wickets,
      legalBalls: nextScore.legalBalls,
      runRate: nextScore.runRate,
    },
  });

  let updatedMatchStatus = match.status === 'UPCOMING' ? 'LIVE' : match.status;
  let matchCompleted = false;
  let predictionScoring = null;

  if (nextScore.overCompleted) {
    predictionScoring = await scoreCompletedOverInTransaction(tx, {
      matchId,
      innings: currentState.innings,
      over: fromBallOverNumber(ball.overNumber),
    });
  }

  if (nextScore.inningsCompleted) {
    if (currentInningsRow) {
      await tx.innings.update({
        where: { id: currentInningsRow.id },
        data: { status: 'COMPLETED' },
      });
    }

    if (currentState.innings >= maxInnings) {
      updatedMatchStatus = 'COMPLETED';
      matchCompleted = true;
    } else {
      updatedMatchStatus = 'INNINGS_BREAK';
    }
  }

  const updatedMatch =
    updatedMatchStatus !== match.status
      ? await tx.match.update({
          where: { id: matchId },
          data: { status: updatedMatchStatus },
        })
      : await tx.match.findUnique({ where: { id: matchId } });

  return {
    ball,
    state: formatMatchState(updatedState),
    match: updatedMatch,
    events: {
      overCompleted: nextScore.overCompleted,
      inningsCompleted: nextScore.inningsCompleted,
      matchCompleted,
      predictionScoring,
      commentaryJobId: commentaryJob ? commentaryJob.id : null,
    },
  };
}

/**
 * Persists a delivery and its updated MatchState inside a single PostgreSQL transaction.
 */
async function recordDelivery(matchId, deliveryInput, options = {}) {
  const prisma = requirePrismaClient();
  return prisma.$transaction((tx) =>
    applyDeliveryInTransaction(tx, matchId, deliveryInput, options)
  );
}

/**
 * Transitions a match from INNINGS_BREAK (or a completed innings) to the next innings,
 * swapping teams automatically if team names are omitted and resetting MatchState counters.
 */
async function startNextInnings(matchId, teamConfig = {}, options = {}) {
  const prisma = requirePrismaClient();
  const maxInnings =
    options.maxInnings === undefined ? DEFAULT_MAX_INNINGS : options.maxInnings;

  return prisma.$transaction(async (tx) => {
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
      throw new AppError(`Match "${matchId}" is already completed`, 409);
    }

    const lockedStates = await tx.$queryRaw`
      SELECT "matchId", innings
      FROM "MatchState"
      WHERE "matchId" = ${matchId}
      FOR UPDATE
    `;

    if (lockedStates.length === 0) {
      throw new AppError(`MatchState for "${matchId}" is not initialized`, 409);
    }

    const nextInningsNumber = match.currentInnings + 1;
    if (nextInningsNumber > maxInnings) {
      throw new AppError(
        `Cannot start innings ${nextInningsNumber}; match allows at most ${maxInnings} innings`,
        409
      );
    }

    const previousInnings = await tx.innings.findUnique({
      where: {
        matchId_inningsNumber: {
          matchId,
          inningsNumber: match.currentInnings,
        },
      },
    });

    if (previousInnings && previousInnings.status !== 'COMPLETED') {
      await tx.innings.update({
        where: { id: previousInnings.id },
        data: { status: 'COMPLETED' },
      });
    }

    const battingTeam =
      teamConfig.battingTeam ||
      (previousInnings ? previousInnings.bowlingTeam : 'Team B');
    const bowlingTeam =
      teamConfig.bowlingTeam ||
      (previousInnings ? previousInnings.battingTeam : 'Team A');

    const innings = await tx.innings.upsert({
      where: {
        matchId_inningsNumber: {
          matchId,
          inningsNumber: nextInningsNumber,
        },
      },
      update: {
        battingTeam,
        bowlingTeam,
        status: 'IN_PROGRESS',
      },
      create: {
        matchId,
        inningsNumber: nextInningsNumber,
        battingTeam,
        bowlingTeam,
        status: 'IN_PROGRESS',
      },
    });

    const updatedMatch = await tx.match.update({
      where: { id: matchId },
      data: {
        currentInnings: nextInningsNumber,
        status: 'LIVE',
      },
    });

    const updatedState = await tx.matchState.update({
      where: { matchId },
      data: {
        innings: nextInningsNumber,
        totalRuns: 0,
        wickets: 0,
        legalBalls: 0,
        runRate: 0,
      },
    });

    return {
      match: updatedMatch,
      state: formatMatchState(updatedState),
      innings,
    };
  });
}

module.exports = {
  EXTRA_TYPES,
  isLegalDelivery,
  calculateDeliveryTotal,
  calculateOvers,
  calculateRunRate,
  normalizeDelivery,
  computeDeliveryCoordinates,
  updateScore,
  formatMatchState,
  applyDeliveryInTransaction,
  recordDelivery,
  startNextInnings,
};
