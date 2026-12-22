const { after, before, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const app = require('../src/app');
const env = require('../src/config/env');
const { getPrismaClient, disconnectDatabase } = require('../src/config/prisma');
const { authorizeRole, USER_ROLES } = require('../src/middleware/auth');

const runId = Date.now();
const fanEmail = `fan-${runId}@krikbuzz.test`;
const adminEmail = `admin-${runId}@krikbuzz.test`;
const fanPassword = 'SecurePassword123';
const adminPassword = 'AdminPassword123';
const tempMatchId = `test-match-${runId}`;
const emptyMatchId = `empty-match-${runId}`;

let server;
let baseUrl;
let prisma;
let fanToken;
let adminToken;

async function requestJson(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  const body = await response.json();
  return { status: response.status, body };
}

before(async () => {
  prisma = getPrismaClient();
  assert.ok(prisma, 'Prisma client must be initialized (check DATABASE_URL)');
  assert.ok(env.jwtSecret, 'JWT_SECRET must be set in server/.env');

  server = http.createServer(app);
  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  if (prisma) {
    await prisma.user.deleteMany({
      where: {
        email: {
          in: [fanEmail, adminEmail],
        },
      },
    });
    await prisma.match.deleteMany({
      where: { id: { in: [tempMatchId, emptyMatchId] } },
    });
  }

  if (server && server.listening) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDatabase();
});

describe('Day 1 Regression', () => {
  it('GET /api/health returns { status: "ok" }', async () => {
    const res = await requestJson('/api/health');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok' });
  });
});

describe('Authentication', () => {
  it('Signup succeeds, forces FAN role, hashes password, and omits passwordHash', async () => {
    const res = await requestJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Aditya Fan',
        email: fanEmail,
        password: fanPassword,
      }),
    });

    assert.equal(res.status, 201);
    assert.ok(res.body.token, 'Expected JWT token on signup');
    assert.equal(res.body.user.name, 'Aditya Fan');
    assert.equal(res.body.user.email, fanEmail);
    assert.equal(res.body.user.role, 'FAN');
    assert.equal(res.body.user.passwordHash, undefined);

    fanToken = res.body.token;

    const dbUser = await prisma.user.findUnique({
      where: { email: fanEmail },
    });
    assert.ok(dbUser, 'User should exist in PostgreSQL');
    assert.notEqual(dbUser.passwordHash, fanPassword);
    assert.match(dbUser.passwordHash, /^\$2[aby]\$/);
    const passwordMatches = await bcrypt.compare(
      fanPassword,
      dbUser.passwordHash
    );
    assert.equal(passwordMatches, true);
  });

  it('Rejects duplicate signup email with HTTP 409', async () => {
    const res = await requestJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Duplicate User',
        email: fanEmail.toUpperCase(),
        password: fanPassword,
      }),
    });

    assert.equal(res.status, 409);
    assert.match(res.body.error, /already exists/i);
  });

  it('Rejects public signup attempting to select ADMIN role with HTTP 403', async () => {
    const res = await requestJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Escalation Attempt',
        email: `escalate-${runId}@krikbuzz.test`,
        password: fanPassword,
        role: 'ADMIN',
      }),
    });

    assert.equal(res.status, 403);
  });

  it('Rejects invalid email with HTTP 400', async () => {
    const res = await requestJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Bad Email',
        email: 'not-an-email',
        password: fanPassword,
      }),
    });

    assert.equal(res.status, 400);
    assert.match(res.body.error, /valid email/i);
  });

  it('Rejects short password with HTTP 400', async () => {
    const res = await requestJson('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify({
        name: 'Short Pass',
        email: `short-${runId}@krikbuzz.test`,
        password: '12345',
      }),
    });

    assert.equal(res.status, 400);
    assert.match(res.body.error, /password/i);
  });

  it('Logs in successfully with valid credentials and returns public user', async () => {
    const res = await requestJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: fanEmail,
        password: fanPassword,
      }),
    });

    assert.equal(res.status, 200);
    assert.ok(res.body.token);
    assert.equal(res.body.user.email, fanEmail);
    assert.equal(res.body.user.role, 'FAN');
    assert.equal(res.body.user.passwordHash, undefined);
    fanToken = res.body.token;
  });

  it('Rejects wrong password and nonexistent email with HTTP 401', async () => {
    const wrongPassRes = await requestJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: fanEmail,
        password: 'WrongPassword999',
      }),
    });

    assert.equal(wrongPassRes.status, 401);
    assert.match(wrongPassRes.body.error, /invalid/i);

    const missingUserRes = await requestJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: `nonexistent-${runId}@krikbuzz.test`,
        password: fanPassword,
      }),
    });

    assert.equal(missingUserRes.status, 401);
    assert.match(missingUserRes.body.error, /invalid/i);
  });

  it('Rejects malformed JSON and non-object request bodies with HTTP 400', async () => {
    const malformedRes = await requestJson('/api/auth/signup', {
      method: 'POST',
      body: '{invalid-json',
    });
    assert.equal(malformedRes.status, 400);

    const arrayBodyRes = await requestJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(['not-an-object']),
    });
    assert.equal(arrayBodyRes.status, 400);
  });
});

describe('Authorization & JWT Verification', () => {
  it('Rejects missing JWT on protected endpoints with HTTP 401', async () => {
    const meRes = await requestJson('/api/auth/me');
    assert.equal(meRes.status, 401);

    const adminCheckRes = await requestJson('/api/auth/admin-check');
    assert.equal(adminCheckRes.status, 401);
  });

  it('Rejects invalid JWT and wrong-secret JWT with HTTP 401', async () => {
    const malformedRes = await requestJson('/api/auth/me', {
      headers: { Authorization: 'Bearer invalid.jwt.token' },
    });

    assert.equal(malformedRes.status, 401);
    assert.match(malformedRes.body.error, /invalid/i);

    const wrongSecretToken = jwt.sign(
      { sub: 'fake-user-id', role: 'FAN' },
      'completely-wrong-secret-key',
      { expiresIn: '1h' }
    );
    const wrongSecretRes = await requestJson('/api/auth/me', {
      headers: { Authorization: `Bearer ${wrongSecretToken}` },
    });

    assert.equal(wrongSecretRes.status, 401);
    assert.match(wrongSecretRes.body.error, /invalid/i);
  });

  it('Rejects expired JWT with HTTP 401', async () => {
    const user = await prisma.user.findUnique({ where: { email: fanEmail } });
    const expiredToken = jwt.sign(
      { sub: user.id, role: user.role },
      env.jwtSecret,
      { expiresIn: -10 }
    );

    const res = await requestJson('/api/auth/me', {
      headers: { Authorization: `Bearer ${expiredToken}` },
    });

    assert.equal(res.status, 401);
    assert.match(res.body.error, /expired/i);
  });

  it('Allows FAN on GET /api/auth/me and denies FAN on ADMIN route with HTTP 403', async () => {
    const meRes = await requestJson('/api/auth/me', {
      headers: { Authorization: `Bearer ${fanToken}` },
    });

    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.user.email, fanEmail);
    assert.equal(meRes.body.user.role, 'FAN');
    assert.equal('passwordHash' in meRes.body.user, false);

    const adminRes = await requestJson('/api/auth/admin-check', {
      headers: { Authorization: `Bearer ${fanToken}` },
    });
    assert.equal(adminRes.status, 403);
  });

  it('Allows ADMIN on both GET /api/auth/me and GET /api/auth/admin-check', async () => {
    const adminHash = await bcrypt.hash(adminPassword, 10);
    await prisma.user.create({
      data: {
        name: 'Krikbuzz Admin',
        email: adminEmail,
        passwordHash: adminHash,
        role: 'ADMIN',
      },
    });

    const loginRes = await requestJson('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        email: adminEmail,
        password: adminPassword,
      }),
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.user.role, 'ADMIN');
    adminToken = loginRes.body.token;

    const adminCheckRes = await requestJson('/api/auth/admin-check', {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(adminCheckRes.status, 200);
    assert.deepEqual(adminCheckRes.body, { status: 'ok', role: 'ADMIN' });
  });

  it('authorizeRole middleware enforces FAN-only restriction directly', () => {
    const middleware = authorizeRole(USER_ROLES.FAN);
    let capturedErr = null;
    middleware({ user: { role: USER_ROLES.ADMIN } }, {}, (err) => {
      capturedErr = err;
    });
    assert.ok(capturedErr);
    assert.equal(capturedErr.statusCode, 403);
  });
});

describe('Match & Ball APIs', () => {
  it('GET /api/matches returns real PostgreSQL matches including seeded demo match', async () => {
    const res = await requestJson('/api/matches');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body.matches));

    const demoMatch = res.body.matches.find((m) => m.id === 'demo');
    assert.ok(demoMatch, 'Seeded demo match should be present');
    assert.ok(demoMatch.state, 'Demo match should include MatchState');
    assert.ok(Array.isArray(demoMatch.innings));
    assert.equal(demoMatch.innings.length >= 1, true);
  });

  it('GET /api/matches/:id returns match details and 404/400 for missing or invalid IDs', async () => {
    const demoRes = await requestJson('/api/matches/demo');
    assert.equal(demoRes.status, 200);
    assert.equal(demoRes.body.match.id, 'demo');
    assert.equal(demoRes.body.match.state.matchId, 'demo');

    const missingRes = await requestJson('/api/matches/does-not-exist-999');
    assert.equal(missingRes.status, 404);

    const invalidRes = await requestJson('/api/matches/bad$id!');
    assert.equal(invalidRes.status, 400);
  });

  it('GET /api/matches/:id/balls?since=0 returns an empty array when there are no balls', async () => {
    await prisma.match.create({
      data: {
        id: emptyMatchId,
        title: 'Empty Match History Test',
        status: 'UPCOMING',
        currentInnings: 1,
      },
    });

    const emptyRes = await requestJson(
      `/api/matches/${emptyMatchId}/balls?since=0`
    );
    assert.equal(emptyRes.status, 200);
    assert.equal(emptyRes.body.matchId, emptyMatchId);
    assert.equal(emptyRes.body.since, 0);
    assert.deepEqual(emptyRes.body.balls, []);

    const demoRes = await requestJson('/api/matches/demo/balls?since=0');
    assert.equal(demoRes.status, 200);
    assert.equal(demoRes.body.matchId, 'demo');
    assert.ok(Array.isArray(demoRes.body.balls));
  });

  it('GET /api/matches/:id/balls returns balls strictly > since ordered by ascending seq', async () => {
    await prisma.$transaction(async (tx) => {
      await tx.match.create({
        data: {
          id: tempMatchId,
          title: 'Test Match for Ball History',
          status: 'LIVE',
          currentInnings: 1,
          state: {
            create: {
              innings: 1,
              totalRuns: 10,
              wickets: 1,
              legalBalls: 3,
              runRate: 20.0,
            },
          },
        },
      });

      await tx.ball.createMany({
        data: [
          {
            matchId: tempMatchId,
            innings: 1,
            seq: 3,
            overNumber: 0,
            delivery: 3,
            batterRuns: 0,
            extras: 0,
            totalRuns: 0,
            legal: true,
            wicket: true,
            wicketType: 'BOWLED',
          },
          {
            matchId: tempMatchId,
            innings: 1,
            seq: 1,
            overNumber: 0,
            delivery: 1,
            batterRuns: 4,
            extras: 0,
            totalRuns: 4,
            legal: true,
            wicket: false,
          },
          {
            matchId: tempMatchId,
            innings: 1,
            seq: 2,
            overNumber: 0,
            delivery: 2,
            batterRuns: 6,
            extras: 0,
            totalRuns: 6,
            legal: true,
            wicket: false,
          },
        ],
      });
    });

    const allRes = await requestJson(`/api/matches/${tempMatchId}/balls?since=0`);
    assert.equal(allRes.status, 200);
    assert.deepEqual(
      allRes.body.balls.map((b) => b.seq),
      [1, 2, 3]
    );

    const sinceOneRes = await requestJson(
      `/api/matches/${tempMatchId}/balls?since=1`
    );
    assert.equal(sinceOneRes.status, 200);
    assert.deepEqual(
      sinceOneRes.body.balls.map((b) => b.seq),
      [2, 3]
    );

    const sinceThreeRes = await requestJson(
      `/api/matches/${tempMatchId}/balls?since=3`
    );
    assert.equal(sinceThreeRes.status, 200);
    assert.deepEqual(sinceThreeRes.body.balls, []);

    const badSinceRes = await requestJson(
      `/api/matches/${tempMatchId}/balls?since=-1`
    );
    assert.equal(badSinceRes.status, 400);

    const nonIntSinceRes = await requestJson(
      `/api/matches/${tempMatchId}/balls?since=abc`
    );
    assert.equal(nonIntSinceRes.status, 400);

    const overflowSinceRes = await requestJson(
      `/api/matches/${tempMatchId}/balls?since=2147483648`
    );
    assert.equal(overflowSinceRes.status, 400);

    const duplicateSinceRes = await requestJson(
      `/api/matches/${tempMatchId}/balls?since=0&since=1`
    );
    assert.equal(duplicateSinceRes.status, 400);

    const defaultSinceRes = await requestJson(
      `/api/matches/${tempMatchId}/balls`
    );
    assert.equal(defaultSinceRes.status, 200);
    assert.equal(defaultSinceRes.body.since, 0);
    assert.equal(defaultSinceRes.body.balls.length, 3);

    const missingMatchBallsRes = await requestJson(
      '/api/matches/does-not-exist-999/balls?since=0'
    );
    assert.equal(missingMatchBallsRes.status, 404);
  });
});
