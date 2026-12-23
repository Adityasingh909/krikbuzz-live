const AppError = require('../utils/AppError');
const { requirePrismaClient } = require('../config/prisma');
const { broadcastChatMessage } = require('../websocket/wsHub');
const {
  MODERATION_DECISIONS,
  moderateChatMessage,
  validateModerationResult,
} = require('../ai/moderationService');

const MAX_CHAT_TEXT_LENGTH = 500;
const DEFAULT_CHAT_HISTORY_LIMIT = 50;
const MAX_CHAT_HISTORY_LIMIT = 100;

/**
 * Strips script blocks, HTML tags, and control characters, normalizes whitespace,
 * and enforces non-empty + 500-character limits.
 */
function sanitizeAndValidateChatText(rawText) {
  if (typeof rawText !== 'string') {
    throw new AppError('Chat message text must be a string', 400);
  }

  const trimmedRaw = rawText.trim();
  if (trimmedRaw.length > MAX_CHAT_TEXT_LENGTH) {
    throw new AppError(
      `Chat message cannot exceed ${MAX_CHAT_TEXT_LENGTH} characters`,
      400
    );
  }

  const sanitized = trimmedRaw
    .normalize('NFC')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<\/?[a-zA-Z][^>]*>/g, '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();

  if (sanitized.length === 0) {
    throw new AppError('Chat message cannot be empty', 400);
  }

  if (sanitized.length > MAX_CHAT_TEXT_LENGTH) {
    throw new AppError(
      `Chat message cannot exceed ${MAX_CHAT_TEXT_LENGTH} characters`,
      400
    );
  }

  return sanitized;
}

function formatPublicChatMessage(row) {
  return {
    id: row.id,
    matchId: row.matchId,
    userId: row.userId,
    name: row.user ? row.user.name : row.name,
    text: row.text,
    createdAt: row.createdAt,
  };
}

/**
 * Moderates, validates decision, persists approved chat messages in PostgreSQL,
 * and broadcasts ONLY after persistence succeeds.
 * Fail-closed: moderation failures return 503 and blocked content returns 422
 * without persisting or broadcasting.
 */
async function postChatMessage({ matchId, userId, text }, deps = {}) {
  if (!userId || typeof userId !== 'string') {
    throw new AppError('Authenticated user ID is required', 401);
  }

  const cleanText = sanitizeAndValidateChatText(text);
  const prisma = deps.prisma || requirePrismaClient();
  const broadcast = deps.broadcast || broadcastChatMessage;
  const moderate = deps.moderator || moderateChatMessage;

  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(`Match "${matchId}" not found`, 404);
  }

  const rawModeration = await moderate(cleanText, { matchId, userId });
  const moderation = validateModerationResult(rawModeration);

  if (moderation.decision !== MODERATION_DECISIONS.ALLOW) {
    throw new AppError(
      'Your message was blocked by chat safety moderation.',
      422,
      [
        {
          field: 'moderation',
          decision: moderation.decision,
          category: moderation.category,
          reason: moderation.reason,
        },
      ]
    );
  }

  const created = await prisma.chatMessage.create({
    data: {
      matchId,
      userId,
      text: cleanText,
    },
    include: {
      user: {
        select: {
          name: true,
        },
      },
    },
  });

  const message = formatPublicChatMessage(created);
  broadcast(matchId, message);
  return message;
}

/**
 * Fetches newest paginated chat messages for `matchId` efficiently via `(matchId, createdAt)`
 * index, returning chronological (oldest -> newest) order and public sender fields only.
 */
async function getChatHistory(
  { matchId, limit = DEFAULT_CHAT_HISTORY_LIMIT, before = null },
  deps = {}
) {
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > MAX_CHAT_HISTORY_LIMIT
  ) {
    throw new AppError(
      `Query parameter "limit" must be an integer between 1 and ${MAX_CHAT_HISTORY_LIMIT}`,
      400
    );
  }

  const prisma = deps.prisma || requirePrismaClient();
  const match = await prisma.match.findUnique({
    where: { id: matchId },
    select: { id: true },
  });

  if (!match) {
    throw new AppError(`Match "${matchId}" not found`, 404);
  }

  const where = { matchId };

  if (before) {
    const cursorRow = await prisma.chatMessage.findFirst({
      where: { id: before, matchId },
      select: { id: true, createdAt: true },
    });

    if (!cursorRow) {
      throw new AppError('Invalid pagination cursor "before"', 400);
    }

    where.OR = [
      { createdAt: { lt: cursorRow.createdAt } },
      { createdAt: cursorRow.createdAt, id: { lt: cursorRow.id } },
    ];
  }

  const rows = await prisma.chatMessage.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: limit + 1,
    include: {
      user: {
        select: {
          name: true,
        },
      },
    },
  });

  const hasMore = rows.length > limit;
  const pageDesc = hasMore ? rows.slice(0, limit) : rows;
  const messages = pageDesc.reverse().map(formatPublicChatMessage);
  const nextCursor = hasMore && messages.length > 0 ? messages[0].id : null;

  return {
    matchId,
    messages,
    pagination: {
      limit,
      hasMore,
      nextCursor,
    },
  };
}

module.exports = {
  MAX_CHAT_TEXT_LENGTH,
  DEFAULT_CHAT_HISTORY_LIMIT,
  MAX_CHAT_HISTORY_LIMIT,
  sanitizeAndValidateChatText,
  formatPublicChatMessage,
  postChatMessage,
  getChatHistory,
};
