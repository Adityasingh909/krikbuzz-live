const AppError = require('../utils/AppError');
const env = require('../config/env');
const { requirePrismaClient } = require('../config/prisma');
const {
  EXTRA_TYPES,
  recordDelivery,
  startNextInnings,
} = require('../services/scoringService');
const {
  broadcastBallEvent,
  broadcastPredictionUpdateEvent,
  resetBroadcastMatchSequence,
} = require('../websocket/wsHub');
const { notifyCommentaryWorker } = require('../ai/commentaryWorker');

const DEMO_MATCH_ID = 'demo';
const WICKET_TYPES = ['CAUGHT', 'BOWLED', 'LBW', 'RUN_OUT', 'STUMPED'];

const TEAM_BATTING_LINEUPS = Object.freeze({
  India: [
    'Rohit Sharma',
    'Yashasvi Jaiswal',
    'Virat Kohli',
    'Suryakumar Yadav',
    'Rishabh Pant',
    'Hardik Pandya',
    'Ravindra Jadeja',
    'Axar Patel',
    'Kuldeep Yadav',
    'Jasprit Bumrah',
    'Arshdeep Singh',
  ],
  Australia: [
    'Travis Head',
    'Mitchell Marsh',
    'Steve Smith',
    'Glenn Maxwell',
    'Marcus Stoinis',
    'Tim David',
    'Matthew Wade',
    'Pat Cummins',
    'Mitchell Starc',
    'Adam Zampa',
    'Josh Hazlewood',
  ],
});

const TEAM_BOWLING_ATTACKS = Object.freeze({
  India: [
    'Jasprit Bumrah',
    'Arshdeep Singh',
    'Hardik Pandya',
    'Kuldeep Yadav',
    'Ravindra Jadeja',
  ],
  Australia: [
    'Mitchell Starc',
    'Josh Hazlewood',
    'Pat Cummins',
    'Adam Zampa',
    'Glenn Maxwell',
  ],
});

function resolveSimulatedPlayers(inningsRow, stateRow) {
  if (!inningsRow || !stateRow) {
    return { batterName: null, bowlerName: null };
  }
  const battingLineup = TEAM_BATTING_LINEUPS[inningsRow.battingTeam] || [
    `${inningsRow.battingTeam} Opener 1`,
    `${inningsRow.battingTeam} Opener 2`,
    `${inningsRow.battingTeam} Batter 3`,
    `${inningsRow.battingTeam} Batter 4`,
    `${inningsRow.battingTeam} Batter 5`,
    `${inningsRow.battingTeam} Batter 6`,
    `${inningsRow.battingTeam} Batter 7`,
    `${inningsRow.battingTeam} Batter 8`,
    `${inningsRow.battingTeam} Batter 9`,
    `${inningsRow.battingTeam} Batter 10`,
    `${inningsRow.battingTeam} Batter 11`,
  ];
  const bowlingAttack = TEAM_BOWLING_ATTACKS[inningsRow.bowlingTeam] || [
    `${inningsRow.bowlingTeam} Bowler 1`,
    `${inningsRow.bowlingTeam} Bowler 2`,
    `${inningsRow.bowlingTeam} Bowler 3`,
    `${inningsRow.bowlingTeam} Bowler 4`,
    `${inningsRow.bowlingTeam} Bowler 5`,
  ];

  const wickets = stateRow.wickets || 0;
  const legalBalls = stateRow.legalBalls || 0;
  const batterIdx =
    wickets === 0 ? legalBalls % 2 : Math.min(10, wickets + (legalBalls % 2));
  const overIdx = Math.floor(legalBalls / 6);

  return {
    batterName: battingLineup[batterIdx % battingLineup.length],
    bowlerName: bowlingAttack[overIdx % bowlingAttack.length],
  };
}

function pickRandom(items, randomFn = Math.random) {
  return items[Math.floor(randomFn() * items.length)];
}

/**
 * Generates a realistic cricket delivery payload compatible with scoringService.
 */
function generateRealisticDelivery(randomFn = Math.random) {
  const roll = randomFn();

  if (roll < 0.32) {
    return { batterRuns: 0 };
  }
  if (roll < 0.62) {
    return { batterRuns: 1 };
  }
  if (roll < 0.72) {
    return { batterRuns: 2 };
  }
  if (roll < 0.74) {
    return { batterRuns: 3 };
  }
  if (roll < 0.85) {
    return { batterRuns: 4 };
  }
  if (roll < 0.90) {
    return { batterRuns: 6 };
  }
  if (roll < 0.94) {
    const wideExtras = randomFn() < 0.15 ? 5 : 1;
    return { extraType: EXTRA_TYPES.WIDE, extras: wideExtras };
  }
  if (roll < 0.96) {
    const nbBatterRuns = pickRandom([0, 1, 4], randomFn);
    return {
      extraType: EXTRA_TYPES.NO_BALL,
      extras: 1,
      batterRuns: nbBatterRuns,
    };
  }
  if (roll < 0.98) {
    const extraType =
      randomFn() < 0.5 ? EXTRA_TYPES.BYE : EXTRA_TYPES.LEG_BYE;
    const extras = randomFn() < 0.3 ? 2 : 1;
    return { extraType, extras };
  }

  return {
    wicket: true,
    wicketType: pickRandom(WICKET_TYPES, randomFn),
  };
}

/**
 * Resets the demo match exhibition cycle cleanly when it reaches COMPLETED so
 * demo simulation can continue indefinitely during deployment.
 */
async function resetCompletedDemoMatch(matchId) {
  const prisma = requirePrismaClient();

  await prisma.$transaction(async (tx) => {
    await tx.prediction.deleteMany({ where: { matchId } });
    await tx.ball.deleteMany({ where: { matchId } });
    await tx.innings.deleteMany({ where: { matchId } });

    await tx.match.update({
      where: { id: matchId },
      data: {
        status: 'LIVE',
        currentInnings: 1,
      },
    });

    await tx.matchState.update({
      where: { matchId },
      data: {
        innings: 1,
        totalRuns: 0,
        wickets: 0,
        legalBalls: 0,
        runRate: 0,
      },
    });

    await tx.innings.create({
      data: {
        matchId,
        inningsNumber: 1,
        battingTeam: 'India',
        bowlingTeam: 'Australia',
        status: 'IN_PROGRESS',
      },
    });
  });
}

/**
 * Manages background recursive-timeout simulation loops per matchId, preventing
 * duplicate loops, overlapping async executions, and unhandled DB errors.
 */
class MatchSimulatorManager {
  constructor(deps = {}) {
    this.simulators = new Map();
    this.pendingStarts = new Map();
    this.recordDelivery = deps.recordDelivery || recordDelivery;
    this.startNextInnings = deps.startNextInnings || startNextInnings;
    this.deliveryGenerator =
      deps.deliveryGenerator || generateRealisticDelivery;
    this.defaultIntervalMs =
      deps.defaultIntervalMs || env.simulatorIntervalMs;
    this.onBallRecorded = deps.onBallRecorded || broadcastBallEvent;
    this.onPredictionScored =
      deps.onPredictionScored || broadcastPredictionUpdateEvent;
    this.onMatchReset = deps.onMatchReset || resetBroadcastMatchSequence;
    this.onCommentaryNotify =
      deps.onCommentaryNotify || notifyCommentaryWorker;
    this.logger = deps.logger || console;
  }

  log(level, message, meta = {}) {
    const entry = {
      component: 'simulator',
      timestamp: new Date().toISOString(),
      ...meta,
      message,
    };
    const serialized = `[Simulator] ${JSON.stringify(entry)}`;
    if (level === 'error') {
      this.logger.error(serialized);
    } else if (level === 'warn') {
      this.logger.warn(serialized);
    } else {
      this.logger.log(serialized);
    }
  }

  getStatus(matchId) {
    const entry = this.simulators.get(matchId);
    if (!entry) {
      return {
        matchId,
        running: false,
        inFlight: false,
        intervalMs: this.defaultIntervalMs,
        ticksExecuted: 0,
        consecutiveErrors: 0,
        lastError: null,
        lastTickAt: null,
      };
    }

    return {
      matchId: entry.matchId,
      running: entry.running,
      inFlight: entry.inFlight,
      intervalMs: entry.intervalMs,
      autoRestartOnComplete: entry.autoRestartOnComplete,
      ticksExecuted: entry.ticksExecuted,
      consecutiveErrors: entry.consecutiveErrors,
      lastError: entry.lastError,
      lastTickAt: entry.lastTickAt,
    };
  }

  async loadMatchOrThrow(matchId) {
    const prisma = requirePrismaClient();
    const match = await prisma.match.findUnique({
      where: { id: matchId },
      include: {
        state: true,
        innings: { orderBy: { inningsNumber: 'asc' } },
      },
    });

    if (!match) {
      throw new AppError(`Match "${matchId}" not found`, 404);
    }

    return match;
  }

  /**
   * Starts the simulator loop for `matchId` if not already running.
   * Repeated or concurrent calls are idempotent and never create duplicate loops.
   */
  async startSimulator(matchId, options = {}) {
    const existing = this.simulators.get(matchId);
    if (existing && existing.running) {
      this.log('info', 'Simulator start requested while already running', {
        matchId,
      });
      const match = await this.loadMatchOrThrow(matchId);
      return {
        started: false,
        alreadyRunning: true,
        status: 'already_running',
        simulator: this.getStatus(matchId),
        match,
      };
    }

    if (this.pendingStarts.has(matchId)) {
      const initialResult = await this.pendingStarts.get(matchId);
      return {
        ...initialResult,
        started: false,
        alreadyRunning: true,
        status: 'already_running',
      };
    }

    const startPromise = this._startSimulatorInternal(matchId, options).finally(
      () => {
        this.pendingStarts.delete(matchId);
      }
    );
    this.pendingStarts.set(matchId, startPromise);
    return startPromise;
  }

  async _startSimulatorInternal(matchId, options = {}) {

    const match = await this.loadMatchOrThrow(matchId);
    const autoRestartOnComplete =
      options.autoRestartOnComplete !== undefined
        ? Boolean(options.autoRestartOnComplete)
        : matchId === DEMO_MATCH_ID;

    if (match.status === 'COMPLETED' && !autoRestartOnComplete) {
      throw new AppError(
        `Match "${matchId}" is already completed and cannot be simulated`,
        409
      );
    }

    const intervalMs =
      Number.isInteger(options.intervalMs) && options.intervalMs >= 50
        ? options.intervalMs
        : this.defaultIntervalMs;

    const entry = {
      matchId,
      running: true,
      inFlight: false,
      activePromise: null,
      timerId: null,
      intervalMs,
      autoRestartOnComplete,
      maxOvers: options.maxOvers,
      maxWickets: options.maxWickets,
      maxInnings: options.maxInnings,
      deliveryGenerator: options.deliveryGenerator || this.deliveryGenerator,
      ticksExecuted: 0,
      consecutiveErrors: 0,
      lastError: null,
      lastTickAt: null,
    };

    this.simulators.set(matchId, entry);
    this.log('info', 'Simulator started', {
      matchId,
      intervalMs: entry.intervalMs,
      resumedFromStatus: match.status,
      autoRestartOnComplete: entry.autoRestartOnComplete,
    });

    const initialDelayMs =
      options.initialDelayMs !== undefined ? options.initialDelayMs : 0;
    this.scheduleNextTick(entry, initialDelayMs);

    return {
      started: true,
      alreadyRunning: false,
      status: 'started',
      simulator: this.getStatus(matchId),
      match,
    };
  }

  scheduleNextTick(entry, delayMs) {
    if (!entry.running) {
      return;
    }

    if (entry.timerId) {
      clearTimeout(entry.timerId);
    }

    entry.timerId = setTimeout(() => {
      entry.timerId = null;
      if (!entry.running) {
        return;
      }

      const promise = this.runSingleTick(entry).finally(() => {
        if (entry.activePromise === promise) {
          entry.activePromise = null;
        }
      });
      entry.activePromise = promise;
    }, delayMs);
  }

  async runSingleTick(entry) {
    if (!entry.running || entry.inFlight) {
      return;
    }

    entry.inFlight = true;
    let nextDelayMs = entry.intervalMs;

    try {
      const prisma = requirePrismaClient();
      const match = await prisma.match.findUnique({
        where: { id: entry.matchId },
        select: { id: true, status: true, currentInnings: true },
      });

      if (!match) {
        this.log('warn', 'Match no longer exists; stopping simulator', {
          matchId: entry.matchId,
        });
        entry.running = false;
        return;
      }

      if (match.status === 'COMPLETED') {
        if (entry.autoRestartOnComplete) {
          await resetCompletedDemoMatch(entry.matchId);
          this.onMatchReset(entry.matchId);
          this.log('info', 'Restarted completed demo match for new cycle', {
            matchId: entry.matchId,
          });
        } else {
          this.log('info', 'Match completed; stopping simulator', {
            matchId: entry.matchId,
          });
          entry.running = false;
          return;
        }
      } else if (match.status === 'INNINGS_BREAK') {
        const nextInnings = await this.startNextInnings(
          entry.matchId,
          {},
          { maxInnings: entry.maxInnings }
        );
        entry.ticksExecuted += 1;
        entry.consecutiveErrors = 0;
        entry.lastError = null;
        entry.lastTickAt = new Date().toISOString();
        this.log('info', 'Transitioned match to next innings', {
          matchId: entry.matchId,
          innings: nextInnings.state.innings,
        });
        return;
      }

      const deliveryInput = { ...entry.deliveryGenerator() };
      if (
        deliveryInput.batterName === undefined ||
        deliveryInput.bowlerName === undefined
      ) {
        const [activeState, activeInnings] = await Promise.all([
          prisma.matchState.findUnique({
            where: { matchId: entry.matchId },
            select: { innings: true, wickets: true, legalBalls: true },
          }),
          prisma.innings.findUnique({
            where: {
              matchId_inningsNumber: {
                matchId: entry.matchId,
                inningsNumber: match.currentInnings,
              },
            },
            select: { battingTeam: true, bowlingTeam: true },
          }),
        ]);
        const players = resolveSimulatedPlayers(activeInnings, activeState);
        if (deliveryInput.batterName === undefined) {
          deliveryInput.batterName = players.batterName;
        }
        if (deliveryInput.bowlerName === undefined) {
          deliveryInput.bowlerName = players.bowlerName;
        }
      }
      const scoringOptions = {};
      if (entry.maxOvers !== undefined) {
        scoringOptions.maxOvers = entry.maxOvers;
      }
      if (entry.maxWickets !== undefined) {
        scoringOptions.maxWickets = entry.maxWickets;
      }
      if (entry.maxInnings !== undefined) {
        scoringOptions.maxInnings = entry.maxInnings;
      }

      const result = await this.recordDelivery(
        entry.matchId,
        deliveryInput,
        scoringOptions
      );
      const commitHrNs = process.hrtime.bigint().toString();

      entry.ticksExecuted += 1;
      entry.consecutiveErrors = 0;
      entry.lastError = null;
      entry.lastTickAt = new Date().toISOString();

      this.onBallRecorded(result.ball);
      this.onCommentaryNotify();
      if (result.events.overCompleted && result.events.predictionScoring) {
        this.onPredictionScored(entry.matchId, {
          innings: result.events.predictionScoring.innings,
          over: result.events.predictionScoring.over,
          scored: true,
        });
      }

      this.log('info', 'Recorded simulated delivery', {
        matchId: entry.matchId,
        seq: result.ball.seq,
        innings: result.state.innings,
        score: `${result.state.totalRuns}/${result.state.wickets}`,
        overs: result.state.overs,
        extraType: result.ball.extraType,
        wicket: result.ball.wicket,
        commitHrNs,
      });

      if (result.events.matchCompleted && !entry.autoRestartOnComplete) {
        this.log('info', 'Match completed on final delivery; stopping simulator', {
          matchId: entry.matchId,
        });
        entry.running = false;
      }
    } catch (error) {
      entry.consecutiveErrors += 1;
      entry.lastError = error.message;

      if (error.statusCode === 404) {
        this.log('warn', 'Stopping simulator due to missing match', {
          matchId: entry.matchId,
          error: error.message,
        });
        entry.running = false;
        return;
      }

      nextDelayMs = Math.min(
        entry.intervalMs * 2 ** Math.min(entry.consecutiveErrors, 4),
        30000
      );
      this.log('error', 'Simulator tick failed; backing off retry', {
        matchId: entry.matchId,
        consecutiveErrors: entry.consecutiveErrors,
        retryDelayMs: nextDelayMs,
        error: error.message,
      });
    } finally {
      entry.inFlight = false;
      if (entry.running) {
        this.scheduleNextTick(entry, nextDelayMs);
      }
    }
  }

  /**
   * Stops a running simulator gracefully, clearing pending timers and waiting
   * for any active database write to finish.
   */
  async stopSimulator(matchId) {
    const entry = this.simulators.get(matchId);
    if (!entry || !entry.running) {
      if (entry && entry.timerId) {
        clearTimeout(entry.timerId);
        entry.timerId = null;
      }
      return {
        stopped: false,
        status: 'already_stopped',
        simulator: this.getStatus(matchId),
      };
    }

    entry.running = false;
    if (entry.timerId) {
      clearTimeout(entry.timerId);
      entry.timerId = null;
    }

    if (entry.activePromise) {
      await entry.activePromise;
    }

    this.log('info', 'Simulator stopped', { matchId });

    return {
      stopped: true,
      status: 'stopped',
      simulator: this.getStatus(matchId),
    };
  }

  /**
   * Stops all active simulators cleanly on process shutdown.
   */
  async stopAllSimulators() {
    const matchIds = Array.from(this.simulators.keys());
    await Promise.all(matchIds.map((id) => this.stopSimulator(id)));
  }

  /**
   * Automatically starts or resumes simulation for the `demo` match on startup
   * without failing server boot if the database has not been seeded yet.
   */
  async resumeDemoSimulator(options = {}) {
    const prisma = requirePrismaClient();
    const demoMatch = await prisma.match.findUnique({
      where: { id: DEMO_MATCH_ID },
      select: { id: true, status: true },
    });

    if (!demoMatch) {
      this.log(
        'warn',
        'Demo match not found in PostgreSQL; skipping auto-start (run npm run db:seed)',
        { matchId: DEMO_MATCH_ID }
      );
      return null;
    }

    return this.startSimulator(DEMO_MATCH_ID, {
      autoRestartOnComplete: true,
      ...options,
    });
  }
}

const defaultManager = new MatchSimulatorManager();

module.exports = {
  DEMO_MATCH_ID,
  MatchSimulatorManager,
  generateRealisticDelivery,
  resetCompletedDemoMatch,
  startSimulator: (matchId, options) =>
    defaultManager.startSimulator(matchId, options),
  stopSimulator: (matchId) => defaultManager.stopSimulator(matchId),
  stopAllSimulators: () => defaultManager.stopAllSimulators(),
  getSimulatorStatus: (matchId) => defaultManager.getStatus(matchId),
  resumeDemoSimulator: (options) =>
    defaultManager.resumeDemoSimulator(options),
};
