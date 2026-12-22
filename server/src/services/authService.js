const bcrypt = require('bcryptjs');
const AppError = require('../utils/AppError');
const { signAuthToken } = require('../utils/jwt');
const { requirePrismaClient } = require('../config/prisma');

const BCRYPT_SALT_ROUNDS = 10;

function toPublicUser(user) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
  };
}

/**
 * Registers a new FAN user, hashing the password and returning a signed JWT.
 */
async function signup({ name, email, password }) {
  const prisma = requirePrismaClient();
  const normalizedEmail = email.trim().toLowerCase();

  const existingUser = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    select: { id: true },
  });

  if (existingUser) {
    throw new AppError('An account with this email already exists', 409);
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);

  const user = await prisma.user.create({
    data: {
      name: name.trim(),
      email: normalizedEmail,
      passwordHash,
      role: 'FAN',
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
    },
  });

  const token = signAuthToken(user);

  return {
    token,
    user: toPublicUser(user),
  };
}

/**
 * Authenticates a user by email and password and returns a signed JWT.
 */
async function login({ email, password }) {
  const prisma = requirePrismaClient();
  const normalizedEmail = email.trim().toLowerCase();

  const user = await prisma.user.findUnique({
    where: { email: normalizedEmail },
    select: {
      id: true,
      name: true,
      email: true,
      passwordHash: true,
      role: true,
    },
  });

  if (!user) {
    throw new AppError('Invalid email or password', 401);
  }

  const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
  if (!isPasswordValid) {
    throw new AppError('Invalid email or password', 401);
  }

  const token = signAuthToken(user);

  return {
    token,
    user: toPublicUser(user),
  };
}

module.exports = {
  signup,
  login,
  toPublicUser,
};
