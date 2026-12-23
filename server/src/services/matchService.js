const AppError = require('../utils/AppError');
const { requirePrismaClient } = require('../config/prisma');
const { formatMatchState } = require('./scoringService');

function withFormattedState(match) {
  if (!match) {
    return match;
  }
  return {
    ...match,
    state: formatMatchState(match.state),
  };
}

/**
 * Lists all matches with current authoritative state and innings metadata.
 */
async function listMatches() {
  const prisma = requirePrismaClient();
  const matches = await prisma.match.findMany({
    orderBy: { createdAt: 'desc' },
    include: {
      state: true,
      innings: {
        orderBy: { inningsNumber: 'asc' },
      },
    },
  });

  return matches.map(withFormattedState);
}

/**
 * Returns a single match by ID with state and innings details.
 */
async function getMatchById(matchId) {
  const prisma = requirePrismaClient();
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    include: {
      state: true,
      innings: {
        orderBy: { inningsNumber: 'asc' },
      },
    },
  });

  if (!match) {
    throw new AppError(`Match "${matchId}" not found`, 404);
  }

  return withFormattedState(match);
}

/**
 * Returns deliveries strictly greater than `since` ordered by ascending seq.
 */
async function getMatchBalls(matchId, since = 0) {
  const prisma = requirePrismaClient();

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(`Match "${matchId}" not found`, 404);
  }

  const balls = await prisma.ball.findMany({
    where: {
      matchId,
      seq: { gt: since },
    },
    include: {
      aiCommentary: {
        select: {
          status: true,
          content: true,
        },
      },
    },
    orderBy: { seq: 'asc' },
  });

  return {
    matchId,
    since,
    balls,
  };
}

module.exports = {
  listMatches,
  getMatchById,
  getMatchBalls,
};
