const http = require('http');
const { WebSocket, WebSocketServer } = require('ws');
const env = require('../config/env');
const { requirePrismaClient } = require('../config/prisma');
const { PUBLIC_USER_SELECT } = require('../middleware/auth');
const { verifyAuthToken } = require('../utils/jwt');

const WS_PATH = '/ws';
const WS_AUTH_PROTOCOL = 'krikbuzz-auth';
const MATCH_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;
const NON_NEGATIVE_INT_REGEX = /^\d+$/;
const MAX_PG_INT4 = 2147483647;
const DEFAULT_MAX_REPLAY_BUFFER = 5000;

function writeHttpReject(socket, statusCode, message) {
  const statusText = http.STATUS_CODES[statusCode] || 'Error';
  const body = JSON.stringify({ error: message });
  const response = [
    `HTTP/1.1 ${statusCode} ${statusText}`,
    'Connection: close',
    'Content-Type: application/json; charset=utf-8',
    `Content-Length: ${Buffer.byteLength(body)}`,
    '',
    body,
  ].join('\r\n');

  if (socket.writable) {
    socket.write(response);
  }
  socket.destroy();
}

function extractHandshakeToken(request) {
  const authHeader = request.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) {
      return token;
    }
  }

  const protocolHeader = request.headers['sec-websocket-protocol'];
  if (typeof protocolHeader === 'string') {
    const protocols = protocolHeader
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);

    if (protocols.includes(WS_AUTH_PROTOCOL)) {
      const candidate = protocols.find((item) => item !== WS_AUTH_PROTOCOL);
      if (candidate) {
        return candidate;
      }
    }
  }

  return null;
}

function parseAndValidateQuery(requestUrl) {
  const parsed = new URL(requestUrl || '/', 'http://localhost');
  if (parsed.pathname !== WS_PATH) {
    return { notWsPath: true };
  }

  const matchId = (parsed.searchParams.get('matchId') || '').trim();
  if (!MATCH_ID_REGEX.test(matchId)) {
    return {
      statusCode: 400,
      error:
        'Invalid or missing matchId query parameter. Expected 1-64 alphanumeric, underscore, or hyphen characters',
    };
  }

  const rawSince = parsed.searchParams.get('since');
  let since = 0;
  if (rawSince !== null && rawSince !== '') {
    const sinceStr = rawSince.trim();
    if (!NON_NEGATIVE_INT_REGEX.test(sinceStr)) {
      return {
        statusCode: 400,
        error: 'Query parameter "since" must be a non-negative integer',
      };
    }
    const numericSince = Number(sinceStr);
    if (
      !Number.isSafeInteger(numericSince) ||
      numericSince < 0 ||
      numericSince > MAX_PG_INT4
    ) {
      return {
        statusCode: 400,
        error:
          'Query parameter "since" must be a valid 32-bit non-negative integer',
      };
    }
    since = numericSince;
  }

  return { matchId, since };
}

function formatBallBroadcast(ball) {
  return {
    type: 'ball',
    seq: ball.seq,
    matchId: ball.matchId,
    innings: ball.innings,
    overNumber: ball.overNumber,
    delivery: ball.delivery,
    batterRuns: ball.batterRuns,
    extras: ball.extras,
    totalRuns: ball.totalRuns,
    legal: ball.legal,
    wicket: ball.wicket,
  };
}

function formatChatBroadcast(message) {
  return {
    type: 'chat',
    message: {
      id: message.id,
      userId: message.userId,
      name: message.name,
      text: message.text,
      createdAt:
        message.createdAt instanceof Date
          ? message.createdAt.toISOString()
          : message.createdAt,
    },
  };
}

function formatCommentaryBroadcast({ ballSeq, content }) {
  return {
    type: 'commentary',
    ballSeq,
    content,
  };
}

function formatCommentaryStatusBroadcast({ ballSeq, status }) {
  return {
    type: 'commentary_status',
    ballSeq,
    status,
  };
}

function formatPredictionUpdateBroadcast({ matchId, innings, over, scored = false }) {
  return {
    type: 'prediction_update',
    matchId,
    innings,
    over,
    scored,
  };
}

class WebSocketHub {
  constructor(options = {}) {
    this.clientsByMatch = new Map();
    this.lastBroadcastSeqByMatch = new Map();
    this.httpServer = null;
    this.upgradeListener = null;
    this.heartbeatTimer = null;
    this.isClosing = false;

    this.heartbeatIntervalMs =
      options.heartbeatIntervalMs || env.wsHeartbeatIntervalMs;
    this.maxConnections = options.maxConnections || env.wsMaxConnections;
    this.maxConnectionsPerMatch =
      options.maxConnectionsPerMatch || env.wsMaxConnectionsPerMatch;
    this.replayBatchSize = options.replayBatchSize || env.wsReplayBatchSize;
    this.maxBufferedBytes =
      options.maxBufferedBytes || env.wsMaxBufferedBytes;
    this.maxReplayBuffer =
      options.maxReplayBuffer || DEFAULT_MAX_REPLAY_BUFFER;
    this.slowClientTimeoutMs = options.slowClientTimeoutMs || 2000;
    this.onAfterHighWaterMark = options.onAfterHighWaterMark || null;
    this.logger = options.logger || console;

    this.wss = new WebSocketServer({
      noServer: true,
      handleProtocols: (protocols) => {
        if (protocols.has(WS_AUTH_PROTOCOL)) {
          return WS_AUTH_PROTOCOL;
        }
        return false;
      },
    });

    this.wss.on('error', (error) => {
      this.log('error', 'WebSocketServer error', { error: error.message });
    });
  }

  log(level, message, meta = {}) {
    const entry = {
      component: 'websocket',
      timestamp: new Date().toISOString(),
      ...meta,
      message,
    };
    const serialized = `[WS] ${JSON.stringify(entry)}`;
    if (level === 'error') {
      this.logger.error(serialized);
    } else if (level === 'warn') {
      this.logger.warn(serialized);
    } else {
      this.logger.log(serialized);
    }
  }

  getTotalClientCount() {
    let total = 0;
    for (const set of this.clientsByMatch.values()) {
      total += set.size;
    }
    return total;
  }

  getMatchClientCount(matchId) {
    const set = this.clientsByMatch.get(matchId);
    return set ? set.size : 0;
  }

  attach(httpServer) {
    if (this.httpServer) {
      return this;
    }

    this.httpServer = httpServer;
    this.isClosing = false;

    this.upgradeListener = (request, socket, head) => {
      this.handleUpgrade(request, socket, head).catch((error) => {
        this.log('error', 'Unexpected upgrade error', {
          error: error.message,
        });
        writeHttpReject(socket, 500, 'WebSocket upgrade failed');
      });
    };

    this.httpServer.on('upgrade', this.upgradeListener);
    this.startHeartbeat();
    this.log('info', 'WebSocket hub attached to HTTP server', {
      path: WS_PATH,
      heartbeatIntervalMs: this.heartbeatIntervalMs,
      replayBatchSize: this.replayBatchSize,
    });

    return this;
  }

  async handleUpgrade(request, socket, head) {
    if (this.isClosing) {
      writeHttpReject(socket, 503, 'Server is shutting down');
      return;
    }

    const queryResult = parseAndValidateQuery(request.url);
    if (queryResult.notWsPath) {
      writeHttpReject(socket, 404, 'WebSocket endpoint not found');
      return;
    }
    if (queryResult.error) {
      writeHttpReject(socket, queryResult.statusCode, queryResult.error);
      return;
    }

    const token = extractHandshakeToken(request);
    if (!token) {
      writeHttpReject(socket, 401, 'Authentication token is required');
      return;
    }

    let payload;
    try {
      payload = verifyAuthToken(token);
    } catch (error) {
      const msg =
        error.name === 'TokenExpiredError'
          ? 'Authentication token has expired'
          : 'Invalid authentication token';
      writeHttpReject(socket, 401, msg);
      return;
    }

    if (!payload || !payload.sub) {
      writeHttpReject(socket, 401, 'Invalid authentication token');
      return;
    }

    let prisma;
    try {
      prisma = requirePrismaClient();
    } catch {
      writeHttpReject(socket, 503, 'Database is not configured');
      return;
    }

    let user;
    let match;
    try {
      [user, match] = await Promise.all([
        prisma.user.findUnique({
          where: { id: payload.sub },
          select: PUBLIC_USER_SELECT,
        }),
        prisma.match.findUnique({
          where: { id: queryResult.matchId },
          select: { id: true },
        }),
      ]);
    } catch (error) {
      this.log('error', 'Database lookup failed during WebSocket handshake', {
        matchId: queryResult.matchId,
        error: error.message,
      });
      writeHttpReject(socket, 503, 'Database temporarily unavailable');
      return;
    }

    if (!user) {
      writeHttpReject(socket, 401, 'Authenticated user no longer exists');
      return;
    }

    if (!match) {
      writeHttpReject(socket, 404, `Match "${queryResult.matchId}" not found`);
      return;
    }

    if (this.getTotalClientCount() >= this.maxConnections) {
      writeHttpReject(socket, 429, 'WebSocket connection limit reached');
      return;
    }

    if (
      this.getMatchClientCount(queryResult.matchId) >=
      this.maxConnectionsPerMatch
    ) {
      writeHttpReject(
        socket,
        429,
        `Connection limit reached for match "${queryResult.matchId}"`
      );
      return;
    }

    this.wss.handleUpgrade(request, socket, head, (ws) => {
      this.registerClient(ws, {
        matchId: queryResult.matchId,
        since: queryResult.since,
        user,
      });
    });
  }

  registerClient(ws, { matchId, since, user }) {
    // Register for live broadcasts IMMEDIATELY in buffering mode before capturing high-water mark.
    ws.matchId = matchId;
    ws.user = user;
    ws.lastSentSeq = since;
    ws.isReplaying = true;
    ws.replayBuffer = [];
    ws.bufferedSeqSet = new Set();
    ws.isAlive = true;
    ws.isClosed = false;

    let matchClients = this.clientsByMatch.get(matchId);
    if (!matchClients) {
      matchClients = new Set();
      this.clientsByMatch.set(matchId, matchClients);
    }
    matchClients.add(ws);

    const onPong = () => {
      ws.isAlive = true;
    };

    const cleanup = () => {
      ws.isClosed = true;
      ws.isReplaying = false;
      ws.replayBuffer = [];
      ws.bufferedSeqSet.clear();

      ws.off('pong', onPong);
      ws.off('close', cleanup);
      ws.off('error', onError);

      const clients = this.clientsByMatch.get(matchId);
      if (clients) {
        clients.delete(ws);
        if (clients.size === 0) {
          this.clientsByMatch.delete(matchId);
        }
      }
    };

    const onError = (error) => {
      this.log('warn', 'WebSocket client error', {
        matchId,
        userId: user.id,
        error: error.message,
      });
      cleanup();
    };

    ws.on('pong', onPong);
    ws.on('close', cleanup);
    ws.on('error', onError);

    this.log('info', 'WebSocket client connected', {
      matchId,
      userId: user.id,
      since,
      matchClients: matchClients.size,
    });

    ws.replayPromise = this.replayAndHandoff(ws, matchId, since).catch(
      (error) => {
        if (!ws.isClosed && ws.readyState === WebSocket.OPEN) {
          this.log('error', 'Replay failed; closing client for recovery', {
            matchId,
            userId: user.id,
            error: error.message,
          });
          ws.close(1011, 'Replay temporarily unavailable');
        }
      }
    );
  }

  async waitForBackpressure(ws) {
    if (ws.bufferedAmount <= this.maxBufferedBytes) {
      return true;
    }

    const deadline = Date.now() + this.slowClientTimeoutMs;
    while (
      !ws.isClosed &&
      !this.isClosing &&
      ws.readyState === WebSocket.OPEN &&
      ws.bufferedAmount > this.maxBufferedBytes
    ) {
      if (Date.now() >= deadline) {
        this.log('warn', 'Terminating slow WebSocket client exceeding buffer limit', {
          matchId: ws.matchId,
          bufferedAmount: ws.bufferedAmount,
        });
        ws.terminate();
        return false;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }

    return !ws.isClosed && !this.isClosing && ws.readyState === WebSocket.OPEN;
  }

  sendBallToClient(ws, ball) {
    if (ws.isClosed || ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    if (ball.seq <= ws.lastSentSeq) {
      return false;
    }
    if (ws.bufferedAmount > this.maxBufferedBytes) {
      this.log('warn', 'Slow client exceeded bufferedAmount during send; closing', {
        matchId: ws.matchId,
        bufferedAmount: ws.bufferedAmount,
      });
      ws.close(1008, 'Slow consumer');
      return false;
    }

    const serialized = JSON.stringify(formatBallBroadcast(ball));
    try {
      ws.send(serialized, (err) => {
        if (err && !ws.isClosed) {
          this.log('warn', 'Failed sending ball event to client', {
            matchId: ws.matchId,
            seq: ball.seq,
            error: err.message,
          });
        }
      });
      ws.lastSentSeq = ball.seq;
      return true;
    } catch (error) {
      this.log('warn', 'Synchronous send failure for client', {
        matchId: ws.matchId,
        seq: ball.seq,
        error: error.message,
      });
      return false;
    }
  }

  /**
   * Reliable replay/live handoff:
   * 1. Socket already registered in buffering mode (`isReplaying = true`).
   * 2. Capture committed replay high-water mark from PostgreSQL.
   * 3. Paginate persisted balls where `since < seq <= highWaterMark` ascending.
   * 4. Synchronously flush buffered live balls with `seq > highWaterMark` and flip to live.
   */
  async replayAndHandoff(ws, matchId, since) {
    const prisma = requirePrismaClient();

    const maxRows = await prisma.$queryRaw`
      SELECT COALESCE(MAX(seq), 0)::int AS "highWaterMark"
      FROM "Ball"
      WHERE "matchId" = ${matchId}
    `;
    const highWaterMark = maxRows[0] ? maxRows[0].highWaterMark : 0;

    if (this.onAfterHighWaterMark) {
      await this.onAfterHighWaterMark({ matchId, highWaterMark, since, ws });
    }

    if (ws.isClosed || ws.readyState !== WebSocket.OPEN || this.isClosing) {
      return;
    }

    let cursor = since;
    while (cursor < highWaterMark) {
      if (ws.isClosed || ws.readyState !== WebSocket.OPEN || this.isClosing) {
        return;
      }

      const canWrite = await this.waitForBackpressure(ws);
      if (!canWrite) {
        return;
      }

      const batch = await prisma.ball.findMany({
        where: {
          matchId,
          seq: { gt: cursor, lte: highWaterMark },
        },
        orderBy: { seq: 'asc' },
        take: this.replayBatchSize,
      });

      if (batch.length === 0) {
        break;
      }

      for (const ball of batch) {
        if (ws.isClosed || ws.readyState !== WebSocket.OPEN || this.isClosing) {
          return;
        }
        this.sendBallToClient(ws, ball);
        cursor = ball.seq;
      }

      if (cursor < highWaterMark) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    }

    if (ws.isClosed || ws.readyState !== WebSocket.OPEN || this.isClosing) {
      return;
    }

    // Flush buffered events strictly > highWaterMark synchronously before live transition.
    ws.replayBuffer.sort((a, b) => a.seq - b.seq);
    for (const bufferedBall of ws.replayBuffer) {
      if (bufferedBall.seq <= highWaterMark) {
        continue;
      }
      this.sendBallToClient(ws, bufferedBall);
    }

    ws.replayBuffer = [];
    ws.bufferedSeqSet.clear();
    ws.isReplaying = false;

    this.log('info', 'Replay/live handoff completed', {
      matchId,
      since,
      highWaterMark,
      lastSentSeq: ws.lastSentSeq,
    });
  }

  startHeartbeat() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
    }

    this.heartbeatTimer = setInterval(() => {
      this.checkHeartbeats();
    }, this.heartbeatIntervalMs);

    if (typeof this.heartbeatTimer.unref === 'function') {
      this.heartbeatTimer.unref();
    }
  }

  checkHeartbeats() {
    for (const [matchId, clients] of this.clientsByMatch.entries()) {
      for (const ws of Array.from(clients)) {
        if (ws.readyState !== WebSocket.OPEN) {
          clients.delete(ws);
          if (clients.size === 0) {
            this.clientsByMatch.delete(matchId);
          }
          continue;
        }

        if (ws.isAlive === false) {
          this.log('info', 'Terminating stale WebSocket client', {
            matchId,
            userId: ws.user ? ws.user.id : null,
          });
          clients.delete(ws);
          if (clients.size === 0) {
            this.clientsByMatch.delete(matchId);
          }
          ws.terminate();
          continue;
        }

        ws.isAlive = false;
        try {
          ws.ping();
        } catch {
          ws.terminate();
        }
      }
    }
  }

  resetMatchSequence(matchId) {
    this.lastBroadcastSeqByMatch.delete(matchId);
    const clients = this.clientsByMatch.get(matchId);
    if (clients) {
      for (const ws of clients) {
        ws.lastSentSeq = 0;
        ws.replayBuffer = [];
        ws.bufferedSeqSet.clear();
      }
    }
  }

  /**
   * Broadcasts a committed Ball event to all connected clients subscribed to that match.
   * Buffers events on clients still executing replay so live handoff never drops or reorders.
   */
  broadcastBall(ball) {
    if (!ball || !ball.matchId || !Number.isInteger(ball.seq)) {
      return 0;
    }

    const lastBroadcastSeq =
      this.lastBroadcastSeqByMatch.get(ball.matchId) || 0;
    if (ball.seq <= lastBroadcastSeq) {
      return 0;
    }

    this.lastBroadcastSeqByMatch.set(ball.matchId, ball.seq);

    const clients = this.clientsByMatch.get(ball.matchId);
    if (!clients || clients.size === 0) {
      return 0;
    }

    let deliveredCount = 0;

    for (const ws of Array.from(clients)) {
      if (ws.isClosed || ws.readyState !== WebSocket.OPEN) {
        continue;
      }

      if (ws.isReplaying) {
        if (ball.seq > ws.lastSentSeq && !ws.bufferedSeqSet.has(ball.seq)) {
          if (ws.replayBuffer.length >= this.maxReplayBuffer) {
            this.log('warn', 'Replay buffer overflow; terminating slow client', {
              matchId: ball.matchId,
              userId: ws.user ? ws.user.id : null,
            });
            ws.terminate();
            continue;
          }
          ws.bufferedSeqSet.add(ball.seq);
          ws.replayBuffer.push(ball);
          deliveredCount += 1;
        }
        continue;
      }

      if (this.sendBallToClient(ws, ball)) {
        deliveredCount += 1;
      }
    }

    return deliveredCount;
  }

  /**
   * Broadcasts an already-serialized JSON payload to open subscribers of `matchId`.
   */
  broadcastSerialized(matchId, eventLabel, meta, serialized) {
    if (!matchId || !serialized) {
      return 0;
    }

    const clients = this.clientsByMatch.get(matchId);
    if (!clients || clients.size === 0) {
      return 0;
    }

    let deliveredCount = 0;

    for (const ws of Array.from(clients)) {
      if (ws.isClosed || ws.readyState !== WebSocket.OPEN) {
        continue;
      }

      if (ws.bufferedAmount > this.maxBufferedBytes) {
        this.log(
          'warn',
          `Slow client exceeded bufferedAmount during ${eventLabel} broadcast; closing`,
          {
            matchId,
            bufferedAmount: ws.bufferedAmount,
          }
        );
        ws.close(1008, 'Slow consumer');
        continue;
      }

      try {
        ws.send(serialized, (err) => {
          if (err && !ws.isClosed) {
            this.log('warn', `Failed sending ${eventLabel} event to client`, {
              matchId,
              ...meta,
              error: err.message,
            });
          }
        });
        deliveredCount += 1;
      } catch (error) {
        this.log('warn', `Synchronous ${eventLabel} send failure for client`, {
          matchId,
          ...meta,
          error: error.message,
        });
      }
    }

    return deliveredCount;
  }

  /**
   * Broadcasts an already-persisted chat message to open WebSocket subscribers of `matchId`.
   */
  broadcastChat(matchId, message) {
    if (!matchId || !message || !message.id) {
      return 0;
    }
    const serialized = JSON.stringify(formatChatBroadcast(message));
    return this.broadcastSerialized(
      matchId,
      'chat',
      { messageId: message.id },
      serialized
    );
  }

  /**
   * Broadcasts persisted AI ball commentary to open WebSocket subscribers of `matchId`.
   */
  broadcastCommentary(matchId, payload) {
    if (
      !matchId ||
      !payload ||
      !Number.isInteger(payload.ballSeq) ||
      !payload.content
    ) {
      return 0;
    }
    const serialized = JSON.stringify(formatCommentaryBroadcast(payload));
    return this.broadcastSerialized(
      matchId,
      'commentary',
      { ballSeq: payload.ballSeq },
      serialized
    );
  }

  /**
   * Broadcasts commentary lifecycle status (`PROCESSING` / `FAILED`) to open WebSocket subscribers.
   */
  broadcastCommentaryStatus(matchId, payload) {
    if (
      !matchId ||
      !payload ||
      !Number.isInteger(payload.ballSeq) ||
      !payload.status
    ) {
      return 0;
    }
    const serialized = JSON.stringify(formatCommentaryStatusBroadcast(payload));
    return this.broadcastSerialized(
      matchId,
      'commentary_status',
      { ballSeq: payload.ballSeq, status: payload.status },
      serialized
    );
  }

  /**
   * Broadcasts prediction or over-scoring notifications so UI panels refresh cleanly.
   */
  broadcastPredictionUpdate(matchId, payload = {}) {
    if (!matchId) {
      return 0;
    }
    const serialized = JSON.stringify(
      formatPredictionUpdateBroadcast({
        matchId,
        innings: payload.innings ?? null,
        over: payload.over ?? null,
        scored: Boolean(payload.scored),
      })
    );
    return this.broadcastSerialized(
      matchId,
      'prediction_update',
      { matchId },
      serialized
    );
  }

  async close() {
    this.isClosing = true;

    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    if (this.httpServer && this.upgradeListener) {
      this.httpServer.off('upgrade', this.upgradeListener);
      this.upgradeListener = null;
      this.httpServer = null;
    }

    for (const clients of this.clientsByMatch.values()) {
      for (const ws of Array.from(clients)) {
        ws.isClosed = true;
        try {
          if (
            ws.readyState === WebSocket.OPEN ||
            ws.readyState === WebSocket.CONNECTING
          ) {
            ws.close(1001, 'Server shutting down');
          }
        } catch {
          ws.terminate();
        }
      }
    }
    this.clientsByMatch.clear();

    await new Promise((resolve) => {
      this.wss.close(() => resolve());
    });

    this.log('info', 'WebSocket hub closed cleanly');
  }
}

const defaultWsHub = new WebSocketHub();

module.exports = {
  WS_PATH,
  WS_AUTH_PROTOCOL,
  WebSocketHub,
  defaultWsHub,
  formatBallBroadcast,
  formatChatBroadcast,
  formatCommentaryBroadcast,
  formatCommentaryStatusBroadcast,
  formatPredictionUpdateBroadcast,
  attachWebSocketHub: (httpServer) => defaultWsHub.attach(httpServer),
  closeWebSocketHub: () => defaultWsHub.close(),
  broadcastBallEvent: (ball) => defaultWsHub.broadcastBall(ball),
  broadcastChatMessage: (matchId, message) =>
    defaultWsHub.broadcastChat(matchId, message),
  broadcastCommentaryEvent: (matchId, payload) =>
    defaultWsHub.broadcastCommentary(matchId, payload),
  broadcastCommentaryStatusEvent: (matchId, payload) =>
    defaultWsHub.broadcastCommentaryStatus(matchId, payload),
  broadcastPredictionUpdateEvent: (matchId, payload) =>
    defaultWsHub.broadcastPredictionUpdate(matchId, payload),
  resetBroadcastMatchSequence: (matchId) =>
    defaultWsHub.resetMatchSequence(matchId),
};
