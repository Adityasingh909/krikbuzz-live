const env = require('../config/env');
const AppError = require('../utils/AppError');

function notFoundHandler(req, res) {
  res.status(404).json({
    error: `Route not found: ${req.method} ${req.originalUrl}`,
  });
}

function errorHandler(err, req, res, _next) {
  // Handle invalid JSON payloads cleanly before route handlers run.
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ error: 'Invalid JSON request body' });
  }

  if (err.name === 'TokenExpiredError') {
    return res.status(401).json({ error: 'Authentication token has expired' });
  }

  if (err.name === 'JsonWebTokenError' || err.name === 'NotBeforeError') {
    return res.status(401).json({ error: 'Invalid authentication token' });
  }

  // Fallback mapping for PostgreSQL unique constraint violations from Prisma.
  if (err.code === 'P2002') {
    return res.status(409).json({
      error: 'A record with this unique value already exists',
    });
  }

  const statusCode =
    err instanceof AppError || err.statusCode ? err.statusCode : 500;

  if (statusCode >= 500) {
    console.error('[Error]', err.message);
  }

  const payload = {
    error:
      statusCode >= 500 && env.nodeEnv === 'production'
        ? 'Internal server error'
        : err.message || 'Internal server error',
  };

  if (err.details) {
    payload.details = err.details;
  }

  return res.status(statusCode).json(payload);
}

module.exports = {
  notFoundHandler,
  errorHandler,
};
