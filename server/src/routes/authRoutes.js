const express = require('express');
const env = require('../config/env');
const authController = require('../controllers/authController');
const {
  USER_ROLES,
  authenticate,
  authorizeRole,
} = require('../middleware/auth');
const {
  validateRequest,
  validateSignupBody,
  validateLoginBody,
} = require('../middleware/validateRequest');
const {
  InMemorySlidingWindowStore,
  createRateLimitMiddleware,
} = require('../utils/rateLimiter');

function buildClientIpKey(prefix) {
  return (req) => {
    const ip =
      req.ip ||
      (req.socket && req.socket.remoteAddress) ||
      'unknown';
    return `${prefix}:${ip}`;
  };
}

/**
 * Creates the auth router with separate, configurable sliding-window rate limiters
 * for `POST /signup` and `POST /login` (never logging credentials or tokens).
 *
 * Limitation: The default `InMemorySlidingWindowStore` is scoped to a single Node.js
 * process; horizontal multi-instance deployments require a shared Redis store.
 */
function createAuthRouter(options = {}) {
  const router = express.Router();

  const signupRateLimiter =
    options.signupRateLimiter ||
    createRateLimitMiddleware({
      maxRequests: env.authSignupRateLimitMax,
      windowMs: env.authSignupRateLimitWindowMs,
      store: new InMemorySlidingWindowStore({
        maxKeys: env.authRateLimitMaxKeys,
      }),
      keyGenerator: buildClientIpKey('signup'),
      message:
        'Too many signup attempts. Please wait before creating another account.',
    });

  const loginRateLimiter =
    options.loginRateLimiter ||
    createRateLimitMiddleware({
      maxRequests: env.authLoginRateLimitMax,
      windowMs: env.authLoginRateLimitWindowMs,
      store: new InMemorySlidingWindowStore({
        maxKeys: env.authRateLimitMaxKeys,
      }),
      keyGenerator: buildClientIpKey('login'),
      message: 'Too many login attempts. Please wait before trying again.',
    });

  router.post(
    '/signup',
    signupRateLimiter,
    validateRequest([validateSignupBody]),
    authController.signup
  );

  router.post(
    '/login',
    loginRateLimiter,
    validateRequest([validateLoginBody]),
    authController.login
  );

  router.get(
    '/me',
    authenticate,
    authorizeRole(USER_ROLES.FAN, USER_ROLES.ADMIN),
    authController.getMe
  );

  router.get(
    '/admin-check',
    authenticate,
    authorizeRole(USER_ROLES.ADMIN),
    authController.getAdminCheck
  );

  router.signupRateLimiter = signupRateLimiter;
  router.loginRateLimiter = loginRateLimiter;
  return router;
}

const defaultRouter = createAuthRouter();
defaultRouter.createAuthRouter = createAuthRouter;

module.exports = defaultRouter;
