const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const env = require('./config/env');
const healthRoutes = require('./routes/healthRoutes');
const authRoutes = require('./routes/authRoutes');
const matchRoutes = require('./routes/matchRoutes');
const { notFoundHandler, errorHandler } = require('./middleware/errorHandler');

const app = express();

if (env.nodeEnv === 'production' || env.trustProxy) {
  app.set('trust proxy', 1);
}

app.use(helmet());
app.use(
  cors({
    origin: env.clientUrls.length === 1 ? env.clientUrls[0] : env.clientUrls,
    credentials: true,
  })
);
app.use(express.json({ limit: '100kb' }));

app.use('/api', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/matches', matchRoutes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
