const { checkDatabaseConnection } = require('../config/prisma');

function getHealth(req, res) {
  res.status(200).json({ status: 'ok' });
}

async function getReadiness(req, res) {
  try {
    const dbStatus = await checkDatabaseConnection();
    if (!dbStatus.connected) {
      return res.status(503).json({
        status: 'degraded',
        database: 'unconfigured',
      });
    }
    return res.status(200).json({
      status: 'ok',
      database: 'connected',
    });
  } catch {
    return res.status(503).json({
      status: 'degraded',
      database: 'disconnected',
    });
  }
}

module.exports = {
  getHealth,
  getReadiness,
};
