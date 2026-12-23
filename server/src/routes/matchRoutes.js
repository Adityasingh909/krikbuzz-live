const express = require('express');
const env = require('../config/env');
const matchController = require('../controllers/matchController');
const {
  USER_ROLES,
  authenticate,
  authorizeRole,
} = require('../middleware/auth');
const {
  validateRequest,
  validateMatchIdParam,
  validateBallsSinceQuery,
  validateSimulateBody,
  validatePredictionBody,
  validateChatBody,
  validateChatHistoryQuery,
  validateAskBody,
} = require('../middleware/validateRequest');
const {
  InMemorySlidingWindowStore,
  createRateLimitMiddleware,
} = require('../utils/rateLimiter');

function createMatchRouter(options = {}) {
  const router = express.Router();

  const chatRateLimiter =
    options.chatRateLimiter ||
    createRateLimitMiddleware({
      maxRequests: env.chatRateLimitMax,
      windowMs: env.chatRateLimitWindowMs,
      store: new InMemorySlidingWindowStore({
        maxKeys: env.chatRateLimitMaxKeys,
      }),
    });

  const askRateLimiter =
    options.askRateLimiter ||
    createRateLimitMiddleware({
      maxRequests: env.askRateLimitMax,
      windowMs: env.askRateLimitWindowMs,
      store: new InMemorySlidingWindowStore({
        maxKeys: env.chatRateLimitMaxKeys,
      }),
      message: `Ask-the-Match rate limit exceeded. Maximum ${env.askRateLimitMax} questions per ${Math.round(
        env.askRateLimitWindowMs / 1000
      )} seconds.`,
    });

  router.get('/', matchController.getMatches);

  router.get(
    '/:id',
    validateRequest([validateMatchIdParam]),
    matchController.getMatchById
  );

  router.get(
    '/:id/balls',
    validateRequest([validateMatchIdParam, validateBallsSinceQuery]),
    matchController.getMatchBalls
  );

  router.get(
    '/:id/leaderboard',
    validateRequest([validateMatchIdParam]),
    matchController.getMatchLeaderboard
  );

  router.get(
    '/:id/predictions',
    authenticate,
    authorizeRole(USER_ROLES.FAN, USER_ROLES.ADMIN),
    validateRequest([validateMatchIdParam]),
    matchController.getUserPredictions
  );

  router.post(
    '/:id/predictions',
    authenticate,
    authorizeRole(USER_ROLES.FAN),
    validateRequest([validateMatchIdParam, validatePredictionBody]),
    matchController.submitPrediction
  );

  router.get(
    '/:id/chat',
    validateRequest([validateMatchIdParam, validateChatHistoryQuery]),
    matchController.getChatHistory
  );

  const postChatHandler = options.chatModerator
    ? matchController.createPostChatHandler({ moderator: options.chatModerator })
    : matchController.postChatMessage;

  router.post(
    '/:id/chat',
    authenticate,
    authorizeRole(USER_ROLES.FAN, USER_ROLES.ADMIN),
    validateRequest([validateMatchIdParam, validateChatBody]),
    chatRateLimiter,
    postChatHandler
  );

  const askMatchHandler = options.askHandler
    ? matchController.createAskMatchHandler({ askHandler: options.askHandler })
    : matchController.askMatch;

  router.post(
    '/:id/ask',
    authenticate,
    authorizeRole(USER_ROLES.FAN, USER_ROLES.ADMIN),
    validateRequest([validateMatchIdParam, validateAskBody]),
    askRateLimiter,
    askMatchHandler
  );

  router.post(
    '/:id/simulate',
    authenticate,
    authorizeRole(USER_ROLES.ADMIN),
    validateRequest([validateMatchIdParam, validateSimulateBody]),
    matchController.controlSimulation
  );

  router.chatRateLimiter = chatRateLimiter;
  router.askRateLimiter = askRateLimiter;
  return router;
}

const defaultRouter = createMatchRouter();
defaultRouter.createMatchRouter = createMatchRouter;

module.exports = defaultRouter;
