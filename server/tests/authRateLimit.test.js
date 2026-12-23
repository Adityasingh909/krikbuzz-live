const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

const env = require('../src/config/env');
const healthRoutes = require('../src/routes/healthRoutes');
const authRoutes = require('../src/routes/authRoutes');
const { notFoundHandler, errorHandler } = require('../src/middleware/errorHandler');
const { getPrismaClient, disconnectDatabase } = require('../src/config/prisma');
const {
  InMemorySlidingWindowStore,
  createRateLimitMiddleware,
} = require('../src/utils/rateLimiter');

const runId = `authrl-${Date.now()}`;
const createdEmails = [];
let prisma;
let server;
let baseUrl;
let loginLimiter;
let signupLimiter;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postJson(path, body, token = null) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const data = await res.json();
  return { status: res.status, headers: res.headers, body: data };
}

async function getJson(path, token = null) {
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(`${baseUrl}${path}`, { headers });
  const data = await res.json();
  return { status: res.status, headers: res.headers, body: data };
}

before(async () => {
  assert.ok(env.databaseUrl, 'DATABASE_URL must be configured');
  assert.ok(env.jwtSecret, 'JWT_SECRET must be configured');
  prisma = getPrismaClient();

  loginLimiter = createRateLimitMiddleware({
    maxRequests: 3,
    windowMs: 2000,
    store: new InMemorySlidingWindowStore({ maxKeys: 100 }),
    keyGenerator: (req) => `login:${req.ip || 'test'}`,
    message: 'Too many login attempts. Please wait before trying again.',
  });

  signupLimiter = createRateLimitMiddleware({
    maxRequests: 2,
    windowMs: 2000,
    store: new InMemorySlidingWindowStore({ maxKeys: 100 }),
    keyGenerator: (req) => `signup:${req.ip || 'test'}`,
    message: 'Too many signup attempts. Please wait before creating another account.',
  });

  const testApp = express();
  testApp.use(express.json({ limit: '100kb' }));
  testApp.use('/api', healthRoutes);
  testApp.use(
    '/api/auth',
    authRoutes.createAuthRouter({
      loginRateLimiter: loginLimiter,
      signupRateLimiter: signupLimiter,
    })
  );
  testApp.use(notFoundHandler);
  testApp.use(errorHandler);

  server = http.createServer(testApp);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

beforeEach(() => {
  loginLimiter.store.reset();
  signupLimiter.store.reset();
});

after(async () => {
  if (prisma && createdEmails.length > 0) {
    await prisma.user.deleteMany({
      where: { email: { in: createdEmails } },
    });
  }
  if (server && server.listening) {
    await new Promise((r) => server.close(r));
  }
  await disconnectDatabase();
});

describe('Authentication Rate Limiting (POST /api/auth/login & POST /api/auth/signup)', () => {
  it('Allows normal signup/login, blocks exceeded login with 429 without leaking credentials, and keeps signup & health isolated', async () => {
    const email = `${runId}-user1@krikbuzz.test`;
    const password = 'SuperSecretPassword99!';
    createdEmails.push(email);

    // 1. Normal signup (slot 1 of 2) -> 201
    const signup1 = await postJson('/api/auth/signup', {
      name: 'Rate Audit User',
      email,
      password,
    });
    assert.equal(signup1.status, 201);
    assert.ok(signup1.body.token);
    const token = signup1.body.token;

    // 2. Normal login attempts (3 of 3) -> 200 / 401
    const loginOk = await postJson('/api/auth/login', { email, password });
    assert.equal(loginOk.status, 200);
    assert.equal(loginOk.headers.get('x-ratelimit-limit'), '3');
    assert.equal(loginOk.headers.get('x-ratelimit-remaining'), '2');

    const loginFail1 = await postJson('/api/auth/login', {
      email,
      password: 'WrongPassword1',
    });
    assert.equal(loginFail1.status, 401);

    const loginFail2 = await postJson('/api/auth/login', {
      email,
      password: 'WrongPassword2',
    });
    assert.equal(loginFail2.status, 401);
    assert.equal(loginFail2.headers.get('x-ratelimit-remaining'), '0');

    // 3. 4th login within 250ms -> HTTP 429, useful error, no password/token leaked
    const loginBlocked = await postJson('/api/auth/login', {
      email,
      password,
    });
    assert.equal(loginBlocked.status, 429);
    assert.match(loginBlocked.body.error, /too many login attempts/i);
    assert.ok(loginBlocked.headers.get('retry-after'));
    const serialized = JSON.stringify(loginBlocked.body);
    assert.equal(serialized.includes(password), false);
    assert.equal(serialized.includes(token), false);

    // 4. Unrelated endpoints (/api/health, /api/auth/me) AND separate signup bucket still work!
    const healthRes = await getJson('/api/health');
    assert.equal(healthRes.status, 200);
    assert.deepEqual(healthRes.body, { status: 'ok' });

    const meRes = await getJson('/api/auth/me', token);
    assert.equal(meRes.status, 200);

    const email2 = `${runId}-user2@krikbuzz.test`;
    createdEmails.push(email2);
    const signup2 = await postJson('/api/auth/signup', {
      name: 'Second Fan',
      email: email2,
      password,
    });
    assert.equal(signup2.status, 201);

    // 5. 3rd signup within 250ms exceeds signup bucket (max 2) -> HTTP 429
    const email3 = `${runId}-user3@krikbuzz.test`;
    const signupBlocked = await postJson('/api/auth/signup', {
      name: 'Third Fan',
      email: email3,
      password,
    });
    assert.equal(signupBlocked.status, 429);
    assert.match(signupBlocked.body.error, /too many signup attempts/i);
    assert.ok(signupBlocked.headers.get('retry-after'));
  });

  it('Resets login and signup rate limits cleanly after the sliding window expires', async () => {
    const email = `${runId}-reset@krikbuzz.test`;
    const password = 'ResetPassword99!';
    createdEmails.push(email);

    const s1 = await postJson('/api/auth/signup', {
      name: 'Reset Fan',
      email,
      password,
    });
    assert.equal(s1.status, 201);

    // Exhaust signup (2nd and 3rd)
    const emailExtra = `${runId}-reset2@krikbuzz.test`;
    createdEmails.push(emailExtra);
    assert.equal(
      (
        await postJson('/api/auth/signup', {
          name: 'Reset Fan 2',
          email: emailExtra,
          password,
        })
      ).status,
      201
    );
    assert.equal(
      (
        await postJson('/api/auth/signup', {
          name: 'Blocked Fan',
          email: `${runId}-blocked@krikbuzz.test`,
          password,
        })
      ).status,
      429
    );

    // Exhaust login (1..3 then 4th -> 429)
    for (let i = 0; i < 3; i += 1) {
      assert.equal(
        (await postJson('/api/auth/login', { email, password })).status,
        200
      );
    }
    assert.equal(
      (await postJson('/api/auth/login', { email, password })).status,
      429
    );

    // Wait past 2000ms window -> both limits expire and allow requests again
    await sleep(2050);

    const loginAfterReset = await postJson('/api/auth/login', {
      email,
      password,
    });
    assert.equal(loginAfterReset.status, 200);

    const emailAfterReset = `${runId}-reset3@krikbuzz.test`;
    createdEmails.push(emailAfterReset);
    const signupAfterReset = await postJson('/api/auth/signup', {
      name: 'Reset Fan 3',
      email: emailAfterReset,
      password,
    });
    assert.equal(signupAfterReset.status, 201);
  });
});
