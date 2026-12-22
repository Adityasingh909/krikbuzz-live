const { Pool } = require('pg');
const { PrismaPg } = require('@prisma/adapter-pg');
const { PrismaClient } = require('@prisma/client');
const env = require('./env');
const AppError = require('../utils/AppError');

let pool = null;
let prisma = null;

/**
 * Lazily initializes and returns the shared PrismaClient instance backed by pg.Pool.
 * Returns null when DATABASE_URL is not configured yet.
 */
function getPrismaClient() {
  if (!env.databaseUrl) {
    return null;
  }

  if (!prisma) {
    pool = new Pool({ connectionString: env.databaseUrl });
    pool.on('error', (err) => {
      console.error('[DB] Unexpected PostgreSQL pool error:', err.message);
    });
    const adapter = new PrismaPg(pool);
    prisma = new PrismaClient({ adapter });
  }

  return prisma;
}

/**
 * Returns the initialized PrismaClient or throws a 500 AppError if unconfigured.
 */
function requirePrismaClient() {
  const client = getPrismaClient();
  if (!client) {
    throw new AppError('Database is not configured', 500);
  }
  return client;
}

/**
 * Verifies PostgreSQL connectivity using Prisma ORM (`SELECT 1`).
 */
async function checkDatabaseConnection() {
  const client = getPrismaClient();
  if (!client) {
    return { configured: false, connected: false };
  }

  await client.$queryRaw`SELECT 1`;
  return { configured: true, connected: true };
}

/**
 * Closes Prisma Client and the underlying pg connection pool gracefully.
 */
async function disconnectDatabase() {
  if (prisma) {
    await prisma.$disconnect();
    prisma = null;
  }
  if (pool) {
    await pool.end();
    pool = null;
  }
}

module.exports = {
  getPrismaClient,
  requirePrismaClient,
  checkDatabaseConnection,
  disconnectDatabase,
};
