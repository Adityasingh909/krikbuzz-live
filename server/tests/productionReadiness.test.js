const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');

const env = require('../src/config/env');
const app = require('../src/app');
const { disconnectDatabase } = require('../src/config/prisma');

let server;
let baseUrl;

before(async () => {
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server && server.listening) {
    await new Promise((r) => server.close(r));
  }
  await disconnectDatabase();
});

describe('Production Readiness Config & Readiness Probes', () => {
  it('Validates required production env variables without exposing secret values', () => {
    const devResult = env.validateProductionEnv({
      nodeEnv: 'development',
      databaseUrl: '',
      jwtSecret: '',
      hasExplicitClientUrl: false,
      clientUrls: [],
    });
    assert.equal(devResult.valid, true);
    assert.deepEqual(devResult.errors, []);

    const missingAll = env.validateProductionEnv({
      nodeEnv: 'production',
      databaseUrl: '',
      jwtSecret: 'short-secret',
      hasExplicitClientUrl: false,
      clientUrls: ['http://localhost:5173'],
    });
    assert.equal(missingAll.valid, false);
    assert.equal(missingAll.errors.length, 3);
    const joined = missingAll.errors.join(' ');
    assert.match(joined, /DATABASE_URL/);
    assert.match(joined, /JWT_SECRET/);
    assert.match(joined, /CLIENT_URL/);
    assert.equal(joined.includes('short-secret'), false);

    const validProd = env.validateProductionEnv({
      nodeEnv: 'production',
      databaseUrl: 'postgresql://user:pass@db.example.com:5432/krikbuzz',
      jwtSecret: 'a-strong-random-production-secret-at-least-32-chars',
      hasExplicitClientUrl: true,
      clientUrls: ['https://krikbuzz.example.com'],
    });
    assert.equal(validProd.valid, true);
    assert.deepEqual(validProd.errors, []);
  });

  it('Reports GET /api/health and GET /api/health/ready without leaking DB credentials', async () => {
    const health = await fetch(`${baseUrl}/api/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { status: 'ok' });

    const ready = await fetch(`${baseUrl}/api/health/ready`);
    assert.equal(ready.status, 200);
    const readyBody = await ready.json();
    assert.deepEqual(readyBody, {
      status: 'ok',
      database: 'connected',
    });
    assert.equal(JSON.stringify(readyBody).includes('postgresql://'), false);
  });
});
