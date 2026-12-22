const AppError = require('../utils/AppError');
const { verifyAuthToken } = require('../utils/jwt');
const { requirePrismaClient } = require('../config/prisma');

const USER_ROLES = Object.freeze({
  FAN: 'FAN',
  ADMIN: 'ADMIN',
});

const PUBLIC_USER_SELECT = {
  id: true,
  name: true,
  email: true,
  role: true,
  createdAt: true,
  updatedAt: true,
};

/**
 * Verifies the Bearer JWT and attaches the authenticated public user record to req.user.
 */
async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError('Authentication token is required', 401);
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
      throw new AppError('Authentication token is required', 401);
    }

    const payload = verifyAuthToken(token);
    if (!payload || !payload.sub) {
      throw new AppError('Invalid authentication token', 401);
    }

    const prisma = requirePrismaClient();

    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      select: PUBLIC_USER_SELECT,
    });

    if (!user) {
      throw new AppError('Authenticated user no longer exists', 401);
    }

    req.user = user;
    return next();
  } catch (error) {
    return next(error);
  }
}

/**
 * Restricts route access to users matching one of the allowed roles.
 */
function authorizeRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return next(new AppError('Authentication required', 401));
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError('You do not have permission to access this resource', 403)
      );
    }

    return next();
  };
}

module.exports = {
  USER_ROLES,
  PUBLIC_USER_SELECT,
  authenticate,
  authorizeRole,
};
