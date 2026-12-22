const AppError = require('../utils/AppError');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MATCH_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;
const NON_NEGATIVE_INT_REGEX = /^\d+$/;
const MAX_PG_INT4 = 2147483647;
const VALID_SIMULATE_ACTIONS = new Set(['start', 'stop', 'status']);

function normalizeObjectBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return null;
  }
  return body;
}

/**
 * Runs an array of synchronous validator functions against req and forwards
 * a structured 400 AppError if any validation checks fail.
 */
function validateRequest(validators) {
  return (req, res, next) => {
    const errors = [];

    for (const validator of validators) {
      const error = validator(req);
      if (error) {
        if (error instanceof AppError) {
          return next(error);
        }
        errors.push(error);
      }
    }

    if (errors.length > 0) {
      return next(new AppError(errors[0].message, 400, errors));
    }

    return next();
  };
}

function validateSignupBody(req) {
  const body = normalizeObjectBody(req.body);
  if (!body) {
    return { field: 'body', message: 'Request body must be a JSON object' };
  }

  if (body.role !== undefined && body.role !== 'FAN') {
    return new AppError(
      'Public signup cannot select an elevated role; accounts default to FAN',
      403
    );
  }

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (name.length < 2 || name.length > 80) {
    return {
      field: 'name',
      message: 'Name must be between 2 and 80 characters',
    };
  }

  const email =
    typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !EMAIL_REGEX.test(email)) {
    return { field: 'email', message: 'Please provide a valid email address' };
  }

  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length < 8 || password.length > 128) {
    return {
      field: 'password',
      message: 'Password must be between 8 and 128 characters',
    };
  }

  req.validatedBody = { name, email, password };
  return null;
}

function validateLoginBody(req) {
  const body = normalizeObjectBody(req.body);
  if (!body) {
    return { field: 'body', message: 'Request body must be a JSON object' };
  }

  const email =
    typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (email.length > 254 || !EMAIL_REGEX.test(email)) {
    return { field: 'email', message: 'Please provide a valid email address' };
  }

  const password = typeof body.password === 'string' ? body.password : '';
  if (!password) {
    return { field: 'password', message: 'Password is required' };
  }

  req.validatedBody = { email, password };
  return null;
}

function validateMatchIdParam(req) {
  const id = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  if (!MATCH_ID_REGEX.test(id)) {
    return {
      field: 'id',
      message:
        'Invalid match ID format. Expected 1-64 alphanumeric, underscore, or hyphen characters',
    };
  }

  req.params.id = id;
  return null;
}

function validateBallsSinceQuery(req) {
  const rawSince = req.query.since;

  if (rawSince === undefined || rawSince === '') {
    req.validatedSince = 0;
    return null;
  }

  if (Array.isArray(rawSince)) {
    return {
      field: 'since',
      message: 'Query parameter "since" must be a single non-negative integer',
    };
  }

  const sinceStr = String(rawSince).trim();
  if (!NON_NEGATIVE_INT_REGEX.test(sinceStr)) {
    return {
      field: 'since',
      message: 'Query parameter "since" must be a non-negative integer',
    };
  }

  const parsed = Number(sinceStr);
  if (!Number.isSafeInteger(parsed) || parsed < 0 || parsed > MAX_PG_INT4) {
    return {
      field: 'since',
      message:
        'Query parameter "since" must be a valid 32-bit non-negative integer',
    };
  }

  req.validatedSince = parsed;
  return null;
}

function validateSimulateBody(req) {
  if (req.body === undefined) {
    req.validatedSimulate = { action: 'start' };
    return null;
  }

  const body = normalizeObjectBody(req.body);
  if (!body) {
    return { field: 'body', message: 'Request body must be a JSON object' };
  }

  const action =
    body.action === undefined
      ? 'start'
      : String(body.action).trim().toLowerCase();

  if (!VALID_SIMULATE_ACTIONS.has(action)) {
    return {
      field: 'action',
      message: 'Invalid action. Allowed: start, stop, status',
    };
  }

  let intervalMs;
  if (body.intervalMs !== undefined) {
    if (
      !Number.isInteger(body.intervalMs) ||
      body.intervalMs < 100 ||
      body.intervalMs > 60000
    ) {
      return {
        field: 'intervalMs',
        message: 'intervalMs must be an integer between 100 and 60000',
      };
    }
    intervalMs = body.intervalMs;
  }

  req.validatedSimulate = { action, intervalMs };
  return null;
}

module.exports = {
  validateRequest,
  validateSignupBody,
  validateLoginBody,
  validateMatchIdParam,
  validateBallsSinceQuery,
  validateSimulateBody,
};
