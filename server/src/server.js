const http = require('http');
const app = require('./app');
const env = require('./config/env');
const {
  checkDatabaseConnection,
  disconnectDatabase,
} = require('./config/prisma');

// Create an explicit Node HTTP server so `ws` can attach to the same port later.
const server = http.createServer(app);

async function startServer() {
  try {
    const dbStatus = await checkDatabaseConnection();
    if (dbStatus.connected) {
      console.log('[DB] PostgreSQL connected via Prisma ORM.');
    } else {
      console.log(
        '[DB] DATABASE_URL is not set; skipping PostgreSQL startup check.'
      );
    }
  } catch (error) {
    console.warn(
      `[DB] PostgreSQL check failed (${error.message}). Server will still start for health checks.`
    );
  }

  server.listen(env.port, () => {
    console.log(
      `[Server] Krikbuzz Live API listening on http://localhost:${env.port} (${env.nodeEnv})`
    );
  });
}

async function shutdown(signal) {
  console.log(`[Server] Received ${signal}. Shutting down gracefully...`);
  server.close(async () => {
    await disconnectDatabase();
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

startServer();
