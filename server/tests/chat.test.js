const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');
const bcrypt = require('bcryptjs');
const { WebSocket } = require('ws');

const env = require('../src/config/env');
const matchRoutes = require('../src/routes/matchRoutes');
const { notFoundHandler, errorHandler } = require('../src/middleware/errorHandler');
const { getPrismaClient, disconnectDatabase } = require('../src/config/prisma');
const { signAuthToken } = require('../src/utils/jwt');
const {
  WS_AUTH_PROTOCOL,
  attachWebSocketHub,
  closeWebSocketHub,
} = require('../src/websocket/wsHub');
const {
  InMemorySlidingWindowStore,
  createRateLimitMiddleware,
} = require('../src/utils/rateLimiter');
const { postChatMessage } = require('../src/services/chatService');

const runId = `chat-${Date.now()}`;
const allowAllModerator = async () => ({
  decision: 'ALLOW',
  category: 'NONE',
  reason: 'Allowed in chat transport integration test',
});
const chatRouter = matchRoutes.createMatchRouter({
  chatModerator: allowAllModerator,
});
let prisma;
let server;
let baseHttpUrl;
let baseWsUrl;
const createdMatchIds = [];
const createdUserIds = [];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function createTempUser({ name, role = 'FAN', suffix }) {
  const passwordHash = await bcrypt.hash('ChatPass123!', 4);
  const user = await prisma.user.create({
    data: {
      name,
      email: `${runId}-${suffix}@krikbuzz.test`,
      passwordHash,
      role,
    },
  });
  createdUserIds.push(user.id);
  const token = signAuthToken(user);
  return { user, token };
}

async function createTempMatch(suffix) {
  const id = `${runId}-${suffix}`;
  createdMatchIds.push(id);
  return prisma.match.create({
    data: {
      id,
      title: `Chat Test Match (${suffix})`,
      status: 'LIVE',
      currentInnings: 1,
      state: {
        create: {
          innings: 1,
          totalRuns: 0,
          wickets: 0,
          legalBalls: 0,
          runRate: 0,
        },
      },
      innings: {
        create: {
          inningsNumber: 1,
          battingTeam: 'India',
          bowlingTeam: 'Australia',
          status: 'IN_PROGRESS',
        },
      },
    },
  });
}

async function requestJson(path, { method = 'GET', token, body } = {}) {
  const headers = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(`${baseHttpUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, headers: res.headers, body: json };
}

function connectChatWs(matchId, token) {
  return new Promise((resolve, reject) => {
    const messages = [];
    const ws = new WebSocket(`${baseWsUrl}/ws?matchId=${matchId}&since=0`, [
      WS_AUTH_PROTOCOL,
      token,
    ]);

    ws.on('message', (raw) => {
      const parsed = JSON.parse(raw.toString());
      if (parsed.type === 'chat') {
        messages.push(parsed);
      }
    });

    ws.once('open', () => resolve({ ws, messages }));
    ws.once('error', (err) => reject(err));
  });
}

function closeWs(ws) {
  return new Promise((resolve) => {
    if (!ws || ws.readyState === WebSocket.CLOSED) {
      resolve();
      return;
    }
    ws.once('close', () => resolve());
    ws.close();
  });
}

before(async () => {
  assert.ok(env.databaseUrl, 'DATABASE_URL must be configured');
  assert.ok(env.jwtSecret, 'JWT_SECRET must be configured');
  prisma = getPrismaClient();

  const chatApp = express();
  chatApp.use(express.json({ limit: '100kb' }));
  chatApp.use('/api/matches', chatRouter);
  chatApp.use(notFoundHandler);
  chatApp.use(errorHandler);

  server = http.createServer(chatApp);
  attachWebSocketHub(server);

  await new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseHttpUrl = `http://127.0.0.1:${addr.port}`;
      baseWsUrl = `ws://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

beforeEach(() => {
  chatRouter.chatRateLimiter.store.reset();
});

after(async () => {
  await closeWebSocketHub();
  if (prisma && createdMatchIds.length > 0) {
    await prisma.match.deleteMany({ where: { id: { in: createdMatchIds } } });
  }
  if (prisma && createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  if (server && server.listening) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDatabase();
});

describe('Bounded Sliding-Window Rate Limiter (Unit & Reset)', () => {
  it('6. Enforces 5 requests per 10s window, resets cleanly after 10s, and bounds memory with LRU eviction', () => {
    let now = 100000;
    const store = new InMemorySlidingWindowStore({
      maxKeys: 2,
      nowFn: () => now,
    });

    for (let i = 0; i < 5; i += 1) {
      const res = store.consume('user:a', { maxRequests: 5, windowMs: 10000 });
      assert.equal(res.allowed, true);
      assert.equal(res.remaining, 4 - i);
      now += 500; // t = 100000, 100500, 101000, 101500, 102000
    }

    // 6th within 10s fails
    const blocked = store.consume('user:a', { maxRequests: 5, windowMs: 10000 });
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.remaining, 0);
    assert.equal(blocked.retryAfterMs, 7500);

    // Advance just past 10s from first event (100000 + 10001 = 110001)
    now = 110001;
    const resetAllowed = store.consume('user:a', {
      maxRequests: 5,
      windowMs: 10000,
    });
    assert.equal(resetAllowed.allowed, true);

    // Verify bounded store cap (maxKeys = 2)
    store.consume('user:b', { maxRequests: 5, windowMs: 10000 });
    store.consume('user:c', { maxRequests: 5, windowMs: 10000 });
    assert.equal(store.size(), 2);
  });

  it('Resets over real wall-clock time on HTTP middleware', async () => {
    const match = await createTempMatch('reset-http');
    const fan = await createTempUser({ name: 'Reset Fan', suffix: 'resetfan' });

    const fastLimiter = createRateLimitMiddleware({
      maxRequests: 2,
      windowMs: 200,
      store: new InMemorySlidingWindowStore({ maxKeys: 50 }),
    });

    const miniApp = express();
    miniApp.use(express.json());
    miniApp.use(
      '/api/matches',
      matchRoutes.createMatchRouter({
        chatRateLimiter: fastLimiter,
        chatModerator: allowAllModerator,
      })
    );
    miniApp.use(errorHandler);

    const miniServer = http.createServer(miniApp);
    await new Promise((r) => miniServer.listen(0, '127.0.0.1', r));
    const miniUrl = `http://127.0.0.1:${miniServer.address().port}`;

    try {
      const sendMsg = (text) =>
        fetch(`${miniUrl}/api/matches/${match.id}/chat`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${fan.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ text }),
        });

      assert.equal((await sendMsg('One')).status, 201);
      assert.equal((await sendMsg('Two')).status, 201);
      const third = await sendMsg('Three');
      assert.equal(third.status, 429);

      await sleep(230);
      const afterWindow = await sendMsg('Four after reset');
      assert.equal(afterWindow.status, 201);
    } finally {
      await new Promise((r) => miniServer.close(r));
    }
  });
});

describe('Fan Chat API, Rate Limiting, DB Failure & Realtime Broadcasting', () => {
  it('1, 2, 3 & 4. Validates auth (401), empty/HTML-empty (400), oversized 501-char (400), and valid <=500-char messages (201)', async () => {
    const match = await createTempMatch('validation');
    const fan = await createTempUser({ name: 'Aarav Fan', suffix: 'valfan' });
    const { ws, messages } = await connectChatWs(match.id, fan.token);

    try {
      // 4. Unauthenticated user rejected 401
      const unauth = await requestJson(`/api/matches/${match.id}/chat`, {
        method: 'POST',
        body: { text: 'Hello!' },
      });
      assert.equal(unauth.status, 401);

      // 2. Empty, whitespace, control, and tag-only messages rejected 400
      for (const emptyText of ['', '   ', '\n\t', '<script>alert(1)</script>']) {
        const res = await requestJson(`/api/matches/${match.id}/chat`, {
          method: 'POST',
          token: fan.token,
          body: { text: emptyText },
        });
        assert.equal(res.status, 400);
      }

      // 3. Oversized (501 chars) rejected 400
      const oversized = await requestJson(`/api/matches/${match.id}/chat`, {
        method: 'POST',
        token: fan.token,
        body: { text: 'a'.repeat(501) },
      });
      assert.equal(oversized.status, 400);

      // Exactly 500 chars succeeds 201
      const maxLenRes = await requestJson(`/api/matches/${match.id}/chat`, {
        method: 'POST',
        token: fan.token,
        body: { text: 'x'.repeat(500) },
      });
      assert.equal(maxLenRes.status, 201);
      assert.equal(maxLenRes.body.message.text.length, 500);

      // 1. Valid message with tag sanitization succeeds 201
      const valid = await requestJson(`/api/matches/${match.id}/chat`, {
        method: 'POST',
        token: fan.token,
        body: { text: '  <script>evil()</script> What a fantastic six!  ' },
      });
      assert.equal(valid.status, 201);
      assert.equal(valid.body.message.text, 'What a fantastic six!');
      assert.equal(valid.body.message.name, 'Aarav Fan');
      assert.equal(valid.body.message.userId, fan.user.id);
      assert.equal(valid.body.message.email, undefined);

      await sleep(40);
      // Only the 2 valid messages were broadcast; rejected ones never broadcast.
      assert.equal(messages.length, 2);
      assert.equal(messages[1].message.text, 'What a fantastic six!');
    } finally {
      await closeWs(ws);
    }
  });

  it('5. Rejects 6th message inside 10s with HTTP 429 and handles concurrent burst without race condition', async () => {
    const match = await createTempMatch('ratelimit');
    const fan = await createTempUser({ name: 'Fast Typer', suffix: 'rlfan' });
    const fanConc = await createTempUser({
      name: 'Burst Typer',
      suffix: 'concrl',
    });
    const { ws, messages } = await connectChatWs(match.id, fan.token);

    try {
      for (let i = 1; i <= 5; i += 1) {
        const res = await requestJson(`/api/matches/${match.id}/chat`, {
          method: 'POST',
          token: fan.token,
          body: { text: `Sequential msg ${i}` },
        });
        assert.equal(res.status, 201);
      }

      const sixth = await requestJson(`/api/matches/${match.id}/chat`, {
        method: 'POST',
        token: fan.token,
        body: { text: 'Blocked 6th message' },
      });
      assert.equal(sixth.status, 429);
      assert.ok(sixth.headers.get('retry-after'));
      assert.equal(sixth.headers.get('x-ratelimit-remaining'), '0');

      // Concurrent burst of 7 requests from fanConc -> strictly 5 pass, 2 receive 429
      const burst = await Promise.all(
        Array.from({ length: 7 }, (_, i) =>
          requestJson(`/api/matches/${match.id}/chat`, {
            method: 'POST',
            token: fanConc.token,
            body: { text: `Concurrent msg ${i + 1}` },
          })
        )
      );

      assert.equal(burst.filter((r) => r.status === 201).length, 5);
      assert.equal(burst.filter((r) => r.status === 429).length, 2);

      await sleep(50);
      assert.equal(messages.length, 10);
      assert.ok(
        messages.every((m) => m.message.text !== 'Blocked 6th message')
      );
    } finally {
      await closeWs(ws);
    }
  });

  it('7, 8, 9 & 10. Broadcasts to same-match users only after DB persistence, isolates matches, and does not broadcast on DB failure', async () => {
    const match1 = await createTempMatch('room-1');
    const match2 = await createTempMatch('room-2');
    const userA = await createTempUser({ name: 'Riya', suffix: 'usera' });
    const userB = await createTempUser({ name: 'Vikram', suffix: 'userb' });

    const cA1 = await connectChatWs(match1.id, userA.token);
    const cB1 = await connectChatWs(match1.id, userB.token);
    const cOtherMatch = await connectChatWs(match2.id, userB.token);

    try {
      // 7 & 10. Two users in match1 both receive broadcast matching exact JSON format & persisted DB record
      const postRes = await requestJson(`/api/matches/${match1.id}/chat`, {
        method: 'POST',
        token: userA.token,
        body: { text: 'Boom! Straight down the ground!' },
      });
      assert.equal(postRes.status, 201);

      await sleep(40);
      assert.equal(cA1.messages.length, 1);
      assert.equal(cB1.messages.length, 1);
      assert.deepEqual(cA1.messages[0], cB1.messages[0]);
      assert.equal(cA1.messages[0].type, 'chat');
      assert.deepEqual(Object.keys(cA1.messages[0].message).sort(), [
        'createdAt',
        'id',
        'name',
        'text',
        'userId',
      ]);
      assert.equal(cA1.messages[0].message.name, 'Riya');
      assert.equal(
        cA1.messages[0].message.text,
        'Boom! Straight down the ground!'
      );

      // Verify persisted row in PostgreSQL matches broadcast
      const savedRow = await prisma.chatMessage.findUnique({
        where: { id: cA1.messages[0].message.id },
      });
      assert.ok(savedRow);
      assert.equal(savedRow.text, 'Boom! Straight down the ground!');

      // 8. Isolation across matches: match2 client received ZERO match1 messages
      assert.equal(cOtherMatch.messages.length, 0);

      // Posting to match2 delivers only to match2 client
      const postMatch2 = await requestJson(`/api/matches/${match2.id}/chat`, {
        method: 'POST',
        token: userB.token,
        body: { text: 'Hello room 2!' },
      });
      assert.equal(postMatch2.status, 201);
      await sleep(40);
      assert.equal(cOtherMatch.messages.length, 1);
      assert.equal(cA1.messages.length, 1);

      // 9. Database failure must reject and NEVER broadcast
      let broadcastCalledOnFailure = false;
      const failingPrisma = {
        match: { findUnique: async () => ({ id: match1.id }) },
        chatMessage: {
          create: async () => {
            throw new Error('Simulated PostgreSQL write failure');
          },
        },
      };

      await assert.rejects(
        () =>
          postChatMessage(
            {
              matchId: match1.id,
              userId: userA.user.id,
              text: 'Should never broadcast',
            },
            {
              prisma: failingPrisma,
              moderator: allowAllModerator,
              broadcast: () => {
                broadcastCalledOnFailure = true;
              },
            }
          ),
        /Simulated PostgreSQL write failure/
      );
      assert.equal(broadcastCalledOnFailure, false);

      // 10. Order guarantee: DB create completes BEFORE broadcast function runs
      let dbPersistedBeforeBroadcast = false;
      const eventsOrder = [];
      const trackingPrisma = {
        match: { findUnique: async () => ({ id: match1.id }) },
        chatMessage: {
          create: async () => {
            eventsOrder.push('db_persist');
            dbPersistedBeforeBroadcast = true;
            return {
              id: 'mock-id-1',
              matchId: match1.id,
              userId: userA.user.id,
              text: 'Persisted first',
              createdAt: new Date(),
              user: { name: 'Riya' },
            };
          },
        },
      };

      await postChatMessage(
        {
          matchId: match1.id,
          userId: userA.user.id,
          text: 'Persisted first',
        },
        {
          prisma: trackingPrisma,
          moderator: allowAllModerator,
          broadcast: () => {
            assert.equal(dbPersistedBeforeBroadcast, true);
            eventsOrder.push('ws_broadcast');
          },
        }
      );
      assert.deepEqual(eventsOrder, ['db_persist', 'ws_broadcast']);
    } finally {
      await Promise.all([
        closeWs(cA1.ws),
        closeWs(cB1.ws),
        closeWs(cOtherMatch.ws),
      ]);
    }
  });
});

describe('Paginated Chat History (GET /api/matches/:id/chat)', () => {
  it('Fetches newest messages efficiently in chronological ascending order without exposing private user data', async () => {
    const match = await createTempMatch('history');
    const fan = await createTempUser({ name: 'History Fan', suffix: 'histfan' });

    const createdIds = [];
    for (let i = 1; i <= 5; i += 1) {
      const res = await requestJson(`/api/matches/${match.id}/chat`, {
        method: 'POST',
        token: fan.token,
        body: { text: `History message ${i}` },
      });
      assert.equal(res.status, 201);
      createdIds.push(res.body.message.id);
    }

    // Page 1 (newest 2, chronological ASC -> [4, 5])
    const page1 = await requestJson(`/api/matches/${match.id}/chat?limit=2`);
    assert.equal(page1.status, 200);
    assert.deepEqual(
      page1.body.messages.map((m) => m.text),
      ['History message 4', 'History message 5']
    );
    assert.equal(page1.body.pagination.limit, 2);
    assert.equal(page1.body.pagination.hasMore, true);
    assert.equal(page1.body.pagination.nextCursor, createdIds[3]);

    // Excludes private fields
    for (const m of page1.body.messages) {
      assert.equal(m.email, undefined);
      assert.equal(m.passwordHash, undefined);
      assert.equal(m.role, undefined);
    }

    // Page 2 using nextCursor -> [2, 3]
    const page2 = await requestJson(
      `/api/matches/${match.id}/chat?limit=2&before=${page1.body.pagination.nextCursor}`
    );
    assert.equal(page2.status, 200);
    assert.deepEqual(
      page2.body.messages.map((m) => m.text),
      ['History message 2', 'History message 3']
    );
    assert.equal(page2.body.pagination.hasMore, true);

    // Page 3 -> [1], hasMore false
    const page3 = await requestJson(
      `/api/matches/${match.id}/chat?limit=2&before=${page2.body.pagination.nextCursor}`
    );
    assert.equal(page3.status, 200);
    assert.deepEqual(
      page3.body.messages.map((m) => m.text),
      ['History message 1']
    );
    assert.equal(page3.body.pagination.hasMore, false);
    assert.equal(page3.body.pagination.nextCursor, null);

    // Validation & 404 errors
    assert.equal(
      (await requestJson(`/api/matches/${match.id}/chat?limit=500`)).status,
      400
    );
    assert.equal(
      (await requestJson(`/api/matches/${match.id}/chat?before=nonexistent-cursor`))
        .status,
      400
    );
    assert.equal(
      (await requestJson('/api/matches/missing-chat-match/chat')).status,
      404
    );
  });
});
