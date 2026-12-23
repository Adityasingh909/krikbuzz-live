const { GoogleGenAI, Type } = require('@google/genai');
const env = require('../config/env');
const AppError = require('../utils/AppError');

const MAX_COMMENTARY_LENGTH = 220;
const MIN_COMMENTARY_LENGTH = 5;

const COMMENTARY_SYSTEM_INSTRUCTION = `You are a concise, grounded cricket broadcast commentator describing a single delivery.
Rules:
1. Write EXACTLY ONE concise line of natural cricket commentary (maximum 150 characters, no line breaks, no bullet points).
2. Rely ONLY on the structured delivery fields provided (innings, overNumber, delivery, batterRuns, extras, extraType, totalRuns, legal, wicket, optional wicketType).
3. STRICT GROUNDING: Never invent player names, team strategies, stadium atmosphere, shot speeds, match totals, targets, or future predictions.
4. When details like shot direction or dismissal fielder are not in the data, stay neutral and accurate (for example: "Crisp shot to the boundary for four!", "Sent sailing over the ropes for six!", "Tight dot ball keeps things quiet.", "Wide signaled, one extra added.", "No-ball called by the umpire.", "Wicket! The batter has to walk back.").
5. Return strictly JSON matching the response schema.`;

const COMMENTARY_RESPONSE_SCHEMA = Object.freeze({
  type: Type.OBJECT,
  properties: {
    commentary: {
      type: Type.STRING,
    },
  },
  required: ['commentary'],
});

/**
 * Extracts strictly permitted factual ball fields for commentary generation.
 */
function buildBallCommentaryInput(ball) {
  if (!ball || typeof ball !== 'object') {
    throw new AppError('Valid ball record is required for commentary', 400);
  }

  const input = {
    innings: ball.innings,
    overNumber: ball.overNumber,
    delivery: ball.delivery,
    batterRuns: ball.batterRuns,
    extras: ball.extras,
    extraType: ball.extraType ?? null,
    totalRuns: ball.totalRuns,
    legal: Boolean(ball.legal),
    wicket: Boolean(ball.wicket),
  };

  if (ball.wicket && ball.wicketType) {
    input.wicketType = String(ball.wicketType);
  }

  return input;
}

function buildCommentaryContents(ballInput) {
  return [
    'Generate one concise line of commentary describing ONLY this verified delivery object:',
    JSON.stringify(ballInput),
  ].join('\n');
}

/**
 * Validates model output is JSON `{ commentary: string }`, single-line, concise,
 * free of markup, and free of blatant contradiction against delivery outcome.
 */
function validateCommentaryOutput(rawOutput, ball) {
  let parsed = rawOutput;

  if (typeof rawOutput === 'string') {
    const trimmed = rawOutput.trim();
    if (!trimmed) {
      throw new AppError('Empty commentary output from provider', 502);
    }
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new AppError('Invalid JSON commentary output from provider', 502);
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AppError('Commentary payload must be a JSON object', 502);
  }

  if (typeof parsed.commentary !== 'string') {
    throw new AppError('Commentary field missing or non-string', 502);
  }

  const normalized = parsed.commentary
    .replace(/[\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (
    normalized.length < MIN_COMMENTARY_LENGTH ||
    normalized.length > MAX_COMMENTARY_LENGTH
  ) {
    throw new AppError('Commentary length out of allowed range', 502);
  }

  if (/<\/?[a-zA-Z][^>]*>|```/.test(normalized)) {
    throw new AppError('Commentary contains disallowed markup', 502);
  }

  if (ball) {
    if (
      ball.totalRuns === 0 &&
      !ball.wicket &&
      /\b(four runs|six runs|hit for four|hit for six|maximum!)\b/i.test(
        normalized
      )
    ) {
      throw new AppError(
        'Commentary contradicts zero-run dot ball outcome',
        502
      );
    }
  }

  return normalized;
}

function createCommentaryService(options = {}) {
  const model = options.model || env.geminiCommentaryModel;
  const timeoutMs =
    Number.isInteger(options.timeoutMs) && options.timeoutMs >= 20
      ? options.timeoutMs
      : env.geminiCommentaryTimeoutMs;
  const injectedClient = options.client || null;
  let cachedApiKey = '';
  let cachedClient = null;

  function getClient() {
    if (injectedClient) {
      return injectedClient;
    }

    const apiKey =
      options.apiKey !== undefined ? options.apiKey : env.geminiApiKey;
    const trimmedKey = typeof apiKey === 'string' ? apiKey.trim() : '';

    if (!trimmedKey) {
      throw new AppError('GEMINI_API_KEY is not configured', 503);
    }

    if (!cachedClient || cachedApiKey !== trimmedKey) {
      cachedClient = new GoogleGenAI({
        apiKey: trimmedKey,
        httpOptions: { timeout: Math.max(timeoutMs, 10000) },
      });
      cachedApiKey = trimmedKey;
    }

    return cachedClient;
  }

  async function generateCommentary(ball) {
    const ballInput = buildBallCommentaryInput(ball);
    const client = getClient();

    const controller = new AbortController();
    let timeoutId = null;

    const timeoutPromise = new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        controller.abort();
        const err = new Error('Commentary provider timed out');
        err.code = 'COMMENTARY_TIMEOUT';
        reject(err);
      }, timeoutMs);
    });

    try {
      const response = await Promise.race([
        client.models.generateContent({
          model,
          contents: buildCommentaryContents(ballInput),
          config: {
            systemInstruction: COMMENTARY_SYSTEM_INSTRUCTION,
            responseMimeType: 'application/json',
            responseSchema: COMMENTARY_RESPONSE_SCHEMA,
            temperature: 0.3,
            maxOutputTokens: 120,
            thinkingConfig: { thinkingBudget: 0 },
            abortSignal: controller.signal,
            httpOptions: { timeout: Math.max(timeoutMs, 10000) },
          },
        }),
        timeoutPromise,
      ]);

      const rawText =
        response && typeof response.text === 'string' ? response.text : '';
      return validateCommentaryOutput(rawText, ballInput);
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    }
  }

  return {
    generateCommentary,
  };
}

const defaultCommentaryService = createCommentaryService();

module.exports = {
  COMMENTARY_SYSTEM_INSTRUCTION,
  COMMENTARY_RESPONSE_SCHEMA,
  buildBallCommentaryInput,
  buildCommentaryContents,
  validateCommentaryOutput,
  createCommentaryService,
  generateBallCommentary: (ball) =>
    defaultCommentaryService.generateCommentary(ball),
};
