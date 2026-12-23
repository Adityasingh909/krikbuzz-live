const AppError = require('./AppError');

const DEFAULT_MAX_KEYS = 10000;
const DEFAULT_MAX_REQUESTS = 5;
const DEFAULT_WINDOW_MS = 10000;

/**
 * Bounded single-instance in-memory sliding-window log rate-limit store.
 *
 * Limitation: In-memory state is scoped to a single Node.js process and will not
 * share quotas across horizontally scaled instances. Replace this store with a
 * Redis Lua-script sorted-set adapter (ZREMRANGEBYSCORE / ZCARD / ZADD / PEXPIRE)
 * when REDIS_URL / multi-instance clustering is configured.
 */
class InMemorySlidingWindowStore {
  constructor(options = {}) {
    this.maxKeys =
      Number.isInteger(options.maxKeys) && options.maxKeys > 0
        ? options.maxKeys
        : DEFAULT_MAX_KEYS;
    this.nowFn =
      typeof options.nowFn === 'function' ? options.nowFn : () => Date.now();
    this.windows = new Map();
  }

  pruneExpired(cutoff) {
    for (const [key, timestamps] of this.windows.entries()) {
      const latest = timestamps[timestamps.length - 1];
      if (latest === undefined || latest <= cutoff) {
        this.windows.delete(key);
      }
    }
  }

  /**
   * Synchronously checks and records a request timestamp so concurrent Node ticks
   * never interleave between read and write (zero TOCTOU race conditions).
   */
  consume(key, { maxRequests, windowMs }) {
    const now = this.nowFn();
    const cutoff = now - windowMs;
    const existing = this.windows.get(key) || [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= maxRequests) {
      const oldest = active[0];
      const retryAfterMs = Math.max(1, oldest + windowMs - now);
      this.windows.delete(key);
      this.windows.set(key, active);

      return {
        allowed: false,
        limit: maxRequests,
        remaining: 0,
        resetMs: oldest + windowMs,
        retryAfterMs,
      };
    }

    if (!this.windows.has(key) && this.windows.size >= this.maxKeys) {
      this.pruneExpired(cutoff);
      if (this.windows.size >= this.maxKeys) {
        const oldestKey = this.windows.keys().next().value;
        if (oldestKey !== undefined) {
          this.windows.delete(oldestKey);
        }
      }
    }

    active.push(now);
    this.windows.delete(key);
    this.windows.set(key, active);

    return {
      allowed: true,
      limit: maxRequests,
      remaining: Math.max(0, maxRequests - active.length),
      resetMs: active[0] + windowMs,
      retryAfterMs: 0,
    };
  }

  reset(key) {
    if (key === undefined) {
      this.windows.clear();
    } else {
      this.windows.delete(key);
    }
  }

  size() {
    return this.windows.size;
  }
}

/**
 * Creates Express rate-limiting middleware backed by either the bounded in-memory
 * sliding window store or an injected distributed store (e.g., Redis).
 */
function createRateLimitMiddleware(options = {}) {
  const maxRequests =
    Number.isInteger(options.maxRequests) && options.maxRequests > 0
      ? options.maxRequests
      : DEFAULT_MAX_REQUESTS;
  const windowMs =
    Number.isInteger(options.windowMs) && options.windowMs > 0
      ? options.windowMs
      : DEFAULT_WINDOW_MS;
  const store = options.store || new InMemorySlidingWindowStore();
  const keyGenerator =
    options.keyGenerator ||
    ((req) => (req.user && req.user.id ? `user:${req.user.id}` : req.ip));
  const errorMessage =
    options.message ||
    `Rate limit exceeded. Maximum ${maxRequests} messages per ${Math.round(
      windowMs / 1000
    )} seconds.`;

  async function rateLimitMiddleware(req, res, next) {
    try {
      const key = keyGenerator(req);
      const result = await store.consume(key, { maxRequests, windowMs });

      res.setHeader('X-RateLimit-Limit', String(result.limit));
      res.setHeader('X-RateLimit-Remaining', String(result.remaining));
      res.setHeader(
        'X-RateLimit-Reset',
        String(Math.ceil(result.resetMs / 1000))
      );

      if (!result.allowed) {
        const retryAfterSec = Math.max(1, Math.ceil(result.retryAfterMs / 1000));
        res.setHeader('Retry-After', String(retryAfterSec));
        return next(
          new AppError(errorMessage, 429, [
            {
              field: 'rateLimit',
              message: errorMessage,
              retryAfterMs: result.retryAfterMs,
            },
          ])
        );
      }

      return next();
    } catch (error) {
      return next(error);
    }
  }

  rateLimitMiddleware.store = store;
  rateLimitMiddleware.maxRequests = maxRequests;
  rateLimitMiddleware.windowMs = windowMs;

  return rateLimitMiddleware;
}

module.exports = {
  DEFAULT_MAX_KEYS,
  DEFAULT_MAX_REQUESTS,
  DEFAULT_WINDOW_MS,
  InMemorySlidingWindowStore,
  createRateLimitMiddleware,
};
