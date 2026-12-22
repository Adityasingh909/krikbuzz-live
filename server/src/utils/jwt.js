const jwt = require('jsonwebtoken');
const env = require('../config/env');
const AppError = require('./AppError');

const JWT_ALGORITHM = 'HS256';

function getJwtSecret() {
  if (!env.jwtSecret) {
    throw new AppError('JWT_SECRET is not configured on the server', 500);
  }
  return env.jwtSecret;
}

/**
 * Signs a JWT token with user identity and role claims using HS256.
 */
function signAuthToken(user, options = {}) {
  return jwt.sign(
    {
      sub: user.id,
      role: user.role,
    },
    getJwtSecret(),
    {
      algorithm: JWT_ALGORITHM,
      expiresIn: options.expiresIn || env.jwtExpiresIn,
    }
  );
}

/**
 * Verifies an HS256 JWT string and returns its decoded payload.
 */
function verifyAuthToken(token) {
  return jwt.verify(token, getJwtSecret(), {
    algorithms: [JWT_ALGORITHM],
  });
}

module.exports = {
  signAuthToken,
  verifyAuthToken,
};
