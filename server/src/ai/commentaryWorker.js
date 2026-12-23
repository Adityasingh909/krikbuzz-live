const crypto = require('crypto');
const env = require('../config/env');
const { getPrismaClient, requirePrismaClient } = require('../config/prisma');
const { generateBallCommentary } = require('./commentaryService');
const {
  broadcastCommentaryEvent,
  broadcastCommentaryStatusEvent,
} = require('../websocket/wsHub');

/**
 * Durably inserts a PENDING commentary outbox job inside the ball commit transaction.
 * Duplicate `ballId` insertions are ignored safely via unique constraint `ON CONFLICT`.
 */
async function enqueueCommentaryJobInTransaction(tx, ballId, options = {}) {
  const maxAttempts =
    Number.isInteger(options.maxAttempts) && options.maxAttempts >= 1
      ? options.maxAttempts
      : env.commentaryMaxAttempts;
  const now = new Date();
  const id = crypto.randomUUID();

  await tx.$executeRaw`
    INSERT INTO "AICommentary" (
      id,
      "ballId",
      content,
      status,
      attempts,
      "maxAttempts",
      "nextRunAt",
      "createdAt",
      "updatedAt"
    )
    VALUES (
      ${id},
      ${ballId},
      '',
      'PENDING'::"AICommentaryStatus",
      0,
      ${maxAttempts},
      ${now},
      ${now},
      ${now}
    )
    ON CONFLICT ("ballId") DO NOTHING
  `;

  return tx.aICommentary.findUnique({ where: { ballId } });
}

async function enqueueCommentaryJob(ballId, options = {}) {
  const prisma = requirePrismaClient();
  return prisma.$transaction((tx) =>
    enqueueCommentaryJobInTransaction(tx, ballId, options)
  );
}

function sanitizeErrorSummary(error) {
  if (!error) {
    return 'Unknown commentary error';
  }
  const code = error.code || error.status || error.statusCode || '';
  const msg = String(error.message || 'Commentary generation failed')
    .replace(/[\r\n\t]+/g, ' ')
    .slice(0, 180);
  return code ? `[${code}] ${msg}` : msg;
}

/**
 * PostgreSQL-backed outbox worker generating ball commentary asynchronously
 * without blocking ball writes, scoreboard updates, or live ball WebSocket broadcasts.
 */
class CommentaryWorkerManager {
  constructor(deps = {}) {
    this.pollIntervalMs =
      Number.isInteger(deps.pollIntervalMs) && deps.pollIntervalMs >= 20
        ? deps.pollIntervalMs
        : env.commentaryPollIntervalMs;
    this.batchSize =
      Number.isInteger(deps.batchSize) && deps.batchSize >= 1
        ? deps.batchSize
        : 5;
    this.baseBackoffMs =
      Number.isInteger(deps.baseBackoffMs) && deps.baseBackoffMs >= 5
        ? deps.baseBackoffMs
        : env.commentaryBaseBackoffMs;
    this.maxBackoffMs =
      Number.isInteger(deps.maxBackoffMs) && deps.maxBackoffMs >= 20
        ? deps.maxBackoffMs
        : 30000;
    this.staleLockMs =
      Number.isInteger(deps.staleLockMs) && deps.staleLockMs >= 50
        ? deps.staleLockMs
        : Math.max(env.geminiCommentaryTimeoutMs + 2000, 6000);
    this.generateCommentary =
      deps.generateCommentary || generateBallCommentary;
    this.onCommentaryReady =
      deps.onCommentaryReady || broadcastCommentaryEvent;
    this.onCommentaryStatus =
      deps.onCommentaryStatus || broadcastCommentaryStatusEvent;
    this.matchId = deps.matchId || null;
    this.logger = deps.logger || console;

    this.running = false;
    this.inFlight = false;
    this.timerId = null;
    this.activePromise = null;
    this.pendingNotify = false;
  }

  log(level, message, meta = {}) {
    const entry = {
      component: 'commentary-worker',
      timestamp: new Date().toISOString(),
      ...meta,
      message,
    };
    const serialized = `[CommentaryWorker] ${JSON.stringify(entry)}`;
    if (level === 'error') {
      this.logger.error(serialized);
    } else if (level === 'warn') {
      this.logger.warn(serialized);
    } else {
      this.logger.log(serialized);
    }
  }

  computeBackoffMs(attempts) {
    const exponent = Math.max(0, attempts - 1);
    return Math.min(this.baseBackoffMs * 2 ** exponent, this.maxBackoffMs);
  }

  /**
   * Reclaims interrupted PROCESSING rows left behind by a worker crash or restart.
   */
  async recoverStaleJobs({ forceAllProcessing = false } = {}) {
    const prisma = getPrismaClient();
    if (!prisma) {
      return { requeued: 0, failed: 0 };
    }

    const now = new Date();
    const staleBefore = forceAllProcessing
      ? new Date(now.getTime() + 1000)
      : new Date(now.getTime() - this.staleLockMs);

    const exhaustedCount = await prisma.$executeRaw`
      UPDATE "AICommentary" c
      SET
        status = 'FAILED'::"AICommentaryStatus",
        "lockedAt" = NULL,
        "lastError" = 'Exceeded max attempts prior to worker recovery',
        "updatedAt" = ${now}
      FROM "Ball" b
      WHERE c."ballId" = b.id
        AND c.status = 'PROCESSING'::"AICommentaryStatus"
        AND (c."lockedAt" IS NULL OR c."lockedAt" <= ${staleBefore})
        AND c.attempts >= c."maxAttempts"
        AND (${this.matchId}::text IS NULL OR b."matchId" = ${this.matchId})
    `;

    const requeuedCount = await prisma.$executeRaw`
      UPDATE "AICommentary" c
      SET
        status = 'PENDING'::"AICommentaryStatus",
        "lockedAt" = NULL,
        "nextRunAt" = ${now},
        "updatedAt" = ${now}
      FROM "Ball" b
      WHERE c."ballId" = b.id
        AND c.status = 'PROCESSING'::"AICommentaryStatus"
        AND (c."lockedAt" IS NULL OR c."lockedAt" <= ${staleBefore})
        AND c.attempts < c."maxAttempts"
        AND (${this.matchId}::text IS NULL OR b."matchId" = ${this.matchId})
    `;

    return {
      requeued: Number(requeuedCount),
      failed: Number(exhaustedCount),
    };
  }

  /**
   * Atomically claims due PENDING or stale PROCESSING jobs using FOR UPDATE SKIP LOCKED.
   */
  async claimDueJobs() {
    const prisma = getPrismaClient();
    if (!prisma) {
      return [];
    }

    const now = new Date();
    const staleBefore = new Date(now.getTime() - this.staleLockMs);

    return prisma.$transaction(async (tx) => {
      const claimed = await tx.$queryRaw`
        WITH candidate AS (
          SELECT c.id, c."nextRunAt", c."createdAt", b.seq
          FROM "AICommentary" c
          INNER JOIN "Ball" b ON b.id = c."ballId"
          WHERE (
            (c.status = 'PENDING'::"AICommentaryStatus" AND c."nextRunAt" <= ${now})
            OR
            (
              c.status = 'PROCESSING'::"AICommentaryStatus"
              AND c."lockedAt" IS NOT NULL
              AND c."lockedAt" <= ${staleBefore}
            )
          )
            AND c.attempts < c."maxAttempts"
            AND (${this.matchId}::text IS NULL OR b."matchId" = ${this.matchId})
          ORDER BY c."nextRunAt" ASC, c."createdAt" ASC, b.seq ASC
          LIMIT ${this.batchSize}
          FOR UPDATE OF c SKIP LOCKED
        ),
        updated AS (
          UPDATE "AICommentary" target
          SET
            status = 'PROCESSING'::"AICommentaryStatus",
            attempts = target.attempts + 1,
            "lockedAt" = ${now},
            "updatedAt" = ${now}
          FROM candidate
          WHERE target.id = candidate.id
          RETURNING
            target.id,
            target."ballId",
            target.attempts,
            target."maxAttempts",
            candidate."nextRunAt",
            candidate."createdAt",
            candidate.seq
        )
        SELECT
          id,
          "ballId",
          attempts,
          "maxAttempts"
        FROM updated
        ORDER BY "nextRunAt" ASC, "createdAt" ASC, seq ASC
      `;

      return claimed;
    });
  }

  async processSingleJob(job) {
    const prisma = requirePrismaClient();
    const ball = await prisma.ball.findUnique({
      where: { id: job.ballId },
      select: {
        id: true,
        matchId: true,
        seq: true,
        innings: true,
        overNumber: true,
        delivery: true,
        batterRuns: true,
        extras: true,
        extraType: true,
        totalRuns: true,
        legal: true,
        wicket: true,
        wicketType: true,
      },
    });

    if (!ball) {
      await prisma.aICommentary.updateMany({
        where: { id: job.id, status: 'PROCESSING' },
        data: {
          status: 'FAILED',
          lockedAt: null,
          lastError: 'Target ball no longer exists',
        },
      });
      return { status: 'FAILED', jobId: job.id };
    }

    this.onCommentaryStatus(ball.matchId, {
      ballSeq: ball.seq,
      status: 'PROCESSING',
    });

    try {
      const content = await this.generateCommentary(ball);
      const now = new Date();

      const updatedRows = await prisma.$queryRaw`
        UPDATE "AICommentary"
        SET
          status = 'READY'::"AICommentaryStatus",
          content = ${content},
          "lockedAt" = NULL,
          "lastError" = NULL,
          "updatedAt" = ${now}
        WHERE id = ${job.id}
          AND status <> 'READY'::"AICommentaryStatus"
        RETURNING id
      `;

      if (updatedRows.length > 0) {
        this.onCommentaryReady(ball.matchId, {
          ballSeq: ball.seq,
          content,
        });
      }

      return {
        status: 'READY',
        jobId: job.id,
        ballId: ball.id,
        ballSeq: ball.seq,
        content,
        broadcasted: updatedRows.length > 0,
      };
    } catch (error) {
      const now = new Date();
      const errorSummary = sanitizeErrorSummary(error);

      if (job.attempts < job.maxAttempts) {
        const delayMs = this.computeBackoffMs(job.attempts);
        const nextRunAt = new Date(now.getTime() + delayMs);

        await prisma.aICommentary.updateMany({
          where: { id: job.id, status: 'PROCESSING' },
          data: {
            status: 'PENDING',
            lockedAt: null,
            nextRunAt,
            lastError: errorSummary,
          },
        });

        this.log('warn', 'Commentary job failed; scheduled retry', {
          jobId: job.id,
          ballId: job.ballId,
          attempt: job.attempts,
          maxAttempts: job.maxAttempts,
          retryDelayMs: delayMs,
        });

        return {
          status: 'PENDING',
          jobId: job.id,
          attempts: job.attempts,
          retryDelayMs: delayMs,
        };
      }

      await prisma.aICommentary.updateMany({
        where: { id: job.id, status: 'PROCESSING' },
        data: {
          status: 'FAILED',
          lockedAt: null,
          lastError: errorSummary,
        },
      });

      this.onCommentaryStatus(ball.matchId, {
        ballSeq: ball.seq,
        status: 'FAILED',
      });

      this.log('error', 'Commentary job exhausted retries; marked FAILED', {
        jobId: job.id,
        ballId: job.ballId,
        attempts: job.attempts,
      });

      return {
        status: 'FAILED',
        jobId: job.id,
        attempts: job.attempts,
      };
    }
  }

  /**
   * Claims and processes one due batch of durable outbox jobs.
   */
  async runOnce() {
    if (this.inFlight) {
      return [];
    }
    this.inFlight = true;

    try {
      const jobs = await this.claimDueJobs();
      if (jobs.length === 0) {
        return [];
      }

      const results = [];
      for (const job of jobs) {
        const outcome = await this.processSingleJob(job);
        results.push(outcome);
      }
      return results;
    } catch (error) {
      this.log('warn', 'Commentary batch cycle failed', {
        error: error.message,
      });
      return [];
    } finally {
      this.inFlight = false;
    }
  }

  scheduleNextTick(delayMs) {
    if (!this.running) {
      return;
    }

    if (this.timerId) {
      clearTimeout(this.timerId);
    }

    this.timerId = setTimeout(() => {
      this.timerId = null;
      if (!this.running) {
        return;
      }

      const promise = this.runOnce()
        .catch(() => [])
        .finally(() => {
          if (this.activePromise === promise) {
            this.activePromise = null;
          }
          if (this.running) {
            const nextDelay = this.pendingNotify ? 0 : this.pollIntervalMs;
            this.pendingNotify = false;
            this.scheduleNextTick(nextDelay);
          }
        });

      this.activePromise = promise;
    }, delayMs);

    if (typeof this.timerId.unref === 'function') {
      this.timerId.unref();
    }
  }

  async start() {
    if (this.running) {
      return;
    }

    this.running = true;
    await this.recoverStaleJobs({ forceAllProcessing: true });
    this.scheduleNextTick(0);
    this.log('info', 'Commentary background worker started', {
      pollIntervalMs: this.pollIntervalMs,
      baseBackoffMs: this.baseBackoffMs,
    });
  }

  /**
   * Non-blocking wakeup signal when a new ball commits. Never blocks callers.
   */
  notify() {
    if (!this.running) {
      return;
    }
    if (this.inFlight) {
      this.pendingNotify = true;
      return;
    }
    this.scheduleNextTick(0);
  }

  async stop() {
    this.running = false;
    this.pendingNotify = false;

    if (this.timerId) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }

    if (this.activePromise) {
      await this.activePromise;
    }
  }
}

const defaultCommentaryWorker = new CommentaryWorkerManager();

module.exports = {
  CommentaryWorkerManager,
  defaultCommentaryWorker,
  enqueueCommentaryJobInTransaction,
  enqueueCommentaryJob,
  startCommentaryWorker: () => defaultCommentaryWorker.start(),
  stopCommentaryWorker: () => defaultCommentaryWorker.stop(),
  notifyCommentaryWorker: () => defaultCommentaryWorker.notify(),
};
