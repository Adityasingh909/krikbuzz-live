const http = require('http');
const app = require('./app');
const env = require('./config/env');
const {
  checkDatabaseConnection,
  disconnectDatabase,
} = require('./config/prisma');

// Create an explicit Node HTTP server so `ws` can attach to the same port later.
const server = http.createServer(app);

let isStarting = false;
let isShuttingDown = false;

function formatDatabaseDiagnostic(error) {
  const message = error && error.message ? error.message : String(error);

  if (message.includes('28000') || /role .* does not exist/i.test(message)) {
    return (
      'PostgreSQL role in DATABASE_URL does not exist yet. ' +
      'Create the role in psql and grant access to the database.'
    );
  }
  if (
    message.includes('28P01') ||
    /password authentication failed/i.test(message)
  ) {
    return 'PostgreSQL password authentication failed. Verify DATABASE_URL credentials in server/.env.';
  }
  if (
    message.includes('3D000') ||
    /database .* does not exist/i.test(message)
  ) {
    return 'Target PostgreSQL database does not exist yet. Create it before running migrations.';
  }
  if (message.includes('ECONNREFUSED')) {
    return 'Could not connect to PostgreSQL on the configured host/port. Ensure PostgreSQL is running.';
  }

  return message;
}

server.on('error', async (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(
      `[Server] Port ${env.port} is already in use (EADDRINUSE). ` +
        `Inspect with "lsof -nP -iTCP:${env.port} -sTCP:LISTEN" ` +
        `or set another PORT in server/.env (for example, PORT=5001).`
    );
  } else if (error.code === 'EACCES') {
    console.error(
      `[Server] Permission denied binding port ${env.port} (EACCES). Use a port >= 1024.`
    );
  } else {
    console.error('[Server] Unexpected HTTP server error:', error.message);
  }

  await disconnectDatabase();
  process.exit(1);
});

async function startServer() {
  if (isStarting || server.listening) {
    return;
  }
  isStarting = true;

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
      `[DB] PostgreSQL check failed: ${formatDatabaseDiagnostic(error)} Server will still start for health checks.`
    );
  }

  server.listen(env.port, () => {
    console.log(
      `[Server] Krikbuzz Live API listening on http://localhost:${env.port} (${env.nodeEnv})`
    );
  });
}

async function shutdown(signal) {
  if (isShuttingDown) {
    return;
  }
  isShuttingDown = true;
  console.log(`[Server] Received ${signal}. Shutting down gracefully...`);

  if (server.listening) {
    server.close(async () => {
      await disconnectDatabase();
      process.exit(0);
    });
    return;
  }

  await disconnectDatabase();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

if (require.main === module) {
  startServer();
}

module.exports = {
  server,
  startServer,
  shutdown,
};
