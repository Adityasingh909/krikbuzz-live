export function formatOversFromLegalBalls(legalBalls = 0) {
  const safeBalls = Math.max(0, Number(legalBalls) || 0);
  return `${Math.floor(safeBalls / 6)}.${safeBalls % 6}`;
}

export function formatRunRateFromCounters(totalRuns = 0, legalBalls = 0) {
  if (!legalBalls || legalBalls <= 0) {
    return 0;
  }
  return Number(((totalRuns * 6) / legalBalls).toFixed(2));
}

export function formatBallBadge(ball) {
  if (ball.wicket) {
    return 'W';
  }
  if (ball.extraType === 'WIDE') {
    return ball.extras > 1 ? `${ball.extras}Wd` : 'Wd';
  }
  if (ball.extraType === 'NO_BALL') {
    return ball.batterRuns > 0 ? `${ball.batterRuns}Nb` : 'Nb';
  }
  if (ball.extraType === 'BYE') {
    return `${ball.extras}B`;
  }
  if (ball.extraType === 'LEG_BYE') {
    return `${ball.extras}Lb`;
  }
  return String(ball.totalRuns ?? 0);
}

export function isValidBallEvent(event) {
  return Boolean(
    event &&
      typeof event === 'object' &&
      event.type === 'ball' &&
      typeof event.matchId === 'string' &&
      Number.isInteger(event.seq) &&
      event.seq > 0 &&
      Number.isInteger(event.innings) &&
      Number.isInteger(event.totalRuns) &&
      typeof event.legal === 'boolean' &&
      typeof event.wicket === 'boolean'
  );
}

function withInitialCommentary(event, pendingCommentaryCache) {
  if (event.aiCommentary) {
    return event;
  }
  const cached = pendingCommentaryCache?.get(event.seq);
  return {
    ...event,
    aiCommentary: cached || { status: 'PENDING', content: '' },
  };
}

/**
 * Applies a server-committed WebSocket `ball` event onto existing client state.
 * - Ignores malformed, wrong-match, or duplicate/stale events (`seq <= lastSeq`).
 * - Detects sequence gaps (`seq > lastSeq + 1`) without advancing `lastSeq`,
 *   requesting replay from the last processed seq.
 * - Attaches initial non-blocking `PENDING` AI commentary state (or cached WS commentary).
 * - Requests authoritative REST resync on innings transitions or demo rollover.
 */
export function applyBallEventToLiveState(
  current,
  event,
  pendingCommentaryCache = null
) {
  const noop = {
    next: current,
    accepted: false,
    overCompleted: false,
    needsReplay: false,
    needsResync: false,
    needsResetSync: false,
  };

  if (!isValidBallEvent(event)) {
    return noop;
  }

  if (!current.match || event.matchId !== current.match.id) {
    return noop;
  }

  // Handle demo exhibition reset cleanly when seq restarts at 1 after >1.
  if (event.seq === 1 && current.lastSeq > 1 && event.innings === 1) {
    return {
      ...noop,
      needsResetSync: true,
    };
  }

  // Duplicate or stale out-of-order frame (`seq <= lastSeq`) -> ignore safely.
  if (event.seq <= current.lastSeq) {
    return noop;
  }

  // Missing sequence gap (`seq > lastSeq + 1`) -> do NOT advance `lastSeq`; request replay.
  if (event.seq > current.lastSeq + 1) {
    return {
      ...noop,
      needsReplay: true,
    };
  }

  const enrichedBall = withInitialCommentary(event, pendingCommentaryCache);
  const currentState = current.match.state || {
    matchId: current.match.id,
    innings: event.innings,
    totalRuns: 0,
    wickets: 0,
    legalBalls: 0,
    runRate: 0,
    overs: '0.0',
  };

  if (event.innings !== currentState.innings) {
    const nextBalls = current.balls.some((b) => b.seq === event.seq)
      ? current.balls
      : [...current.balls, enrichedBall];

    return {
      next: {
        ...current,
        balls: nextBalls,
        lastSeq: event.seq,
      },
      accepted: true,
      overCompleted: false,
      needsReplay: false,
      needsResync: true,
      needsResetSync: false,
    };
  }

  const totalRuns = (currentState.totalRuns || 0) + event.totalRuns;
  const wickets = (currentState.wickets || 0) + (event.wicket ? 1 : 0);
  const legalBalls = (currentState.legalBalls || 0) + (event.legal ? 1 : 0);
  const overCompleted = Boolean(
    event.legal && legalBalls > 0 && legalBalls % 6 === 0
  );

  const nextState = {
    ...currentState,
    totalRuns,
    wickets,
    legalBalls,
    overs: formatOversFromLegalBalls(legalBalls),
    runRate: formatRunRateFromCounters(totalRuns, legalBalls),
  };

  const nextBalls = current.balls.some((b) => b.seq === event.seq)
    ? current.balls
    : [...current.balls, enrichedBall];

  return {
    next: {
      ...current,
      match: {
        ...current.match,
        state: nextState,
      },
      balls: nextBalls,
      lastSeq: event.seq,
    },
    accepted: true,
    overCompleted,
    needsReplay: false,
    needsResync: false,
    needsResetSync: false,
  };
}

/**
 * Applies `commentary` (`READY`) or `commentary_status` (`PROCESSING` / `FAILED`)
 * WebSocket events onto existing balls without mutating ball scoreboard fields.
 */
export function applyCommentaryEventToBalls(
  balls,
  event,
  pendingCommentaryCache = null
) {
  if (!event || typeof event !== 'object' || !Number.isInteger(event.ballSeq)) {
    return { balls, changed: false };
  }

  let nextEntry = null;
  if (event.type === 'commentary' && typeof event.content === 'string') {
    nextEntry = { status: 'READY', content: event.content };
  } else if (
    event.type === 'commentary_status' &&
    typeof event.status === 'string'
  ) {
    nextEntry = { status: event.status, content: '' };
  } else {
    return { balls, changed: false };
  }

  if (pendingCommentaryCache) {
    const existingCached = pendingCommentaryCache.get(event.ballSeq);
    if (existingCached?.status === 'READY' && nextEntry.status !== 'READY') {
      return { balls, changed: false };
    }
    pendingCommentaryCache.set(event.ballSeq, nextEntry);
  }

  let changed = false;
  const updatedBalls = balls.map((ball) => {
    if (ball.seq !== event.ballSeq) {
      return ball;
    }
    if (ball.aiCommentary?.status === 'READY' && nextEntry.status !== 'READY') {
      return ball;
    }
    if (
      ball.aiCommentary?.status === nextEntry.status &&
      (ball.aiCommentary?.content || '') === (nextEntry.content || '')
    ) {
      return ball;
    }
    changed = true;
    return {
      ...ball,
      aiCommentary: nextEntry,
    };
  });

  return {
    balls: changed ? updatedBalls : balls,
    changed,
  };
}

/**
 * Merges incoming chat messages chronologically and deduplicates by message ID.
 */
export function mergeChatMessages(existing, incoming) {
  const incomingList = Array.isArray(incoming) ? incoming : [incoming];
  const byId = new Map();

  for (const msg of existing || []) {
    if (msg && msg.id) {
      byId.set(msg.id, msg);
    }
  }
  for (const msg of incomingList) {
    if (msg && msg.id) {
      byId.set(msg.id, msg);
    }
  }

  return Array.from(byId.values()).sort((a, b) => {
    const timeA = new Date(a.createdAt).getTime();
    const timeB = new Date(b.createdAt).getTime();
    if (timeA !== timeB) {
      return timeA - timeB;
    }
    return String(a.id).localeCompare(String(b.id));
  });
}

/**
 * Derives UI lock status & existing submission state for a selected target over
 * strictly matching server lock semantics (`Match` status + committed `Ball` overNumber).
 */
export function computeOverTargetState({
  matchStatus,
  currentInnings = 1,
  legalBalls = 0,
  balls = [],
  predictions = [],
  targetInnings = 1,
  targetOver = 1,
  userRole = 'FAN',
}) {
  const existingPrediction =
    predictions.find(
      (p) => p.innings === targetInnings && p.over === targetOver
    ) || null;

  if (matchStatus === 'COMPLETED') {
    return {
      isLocked: true,
      lockState: 'MATCH_COMPLETED',
      lockLabel: 'Locked • Match Completed',
      existingPrediction,
    };
  }

  if (userRole === 'ADMIN') {
    return {
      isLocked: true,
      lockState: 'ADMIN_READ_ONLY',
      lockLabel: 'Fan Account Required to Predict',
      existingPrediction,
    };
  }

  if (
    targetInnings < currentInnings ||
    (targetInnings === currentInnings && matchStatus === 'INNINGS_BREAK')
  ) {
    return {
      isLocked: true,
      lockState: 'INNINGS_COMPLETED',
      lockLabel: 'Locked • Innings Completed',
      existingPrediction,
    };
  }

  const targetOverNumber = Math.max(0, targetOver - 1);
  const completedOversInCurrent = Math.floor(legalBalls / 6);
  const overCompleted =
    targetInnings === currentInnings &&
    completedOversInCurrent > targetOverNumber;
  const overStarted = balls.some(
    (b) => b.innings === targetInnings && b.overNumber >= targetOverNumber
  );

  if (overCompleted) {
    return {
      isLocked: true,
      lockState: 'OVER_COMPLETED',
      lockLabel: `Locked • Over ${targetOver} Completed`,
      existingPrediction,
    };
  }

  if (overStarted) {
    return {
      isLocked: true,
      lockState: 'OVER_STARTED',
      lockLabel: `Locked • Over ${targetOver} Started`,
      existingPrediction,
    };
  }

  if (existingPrediction) {
    return {
      isLocked: true,
      lockState: 'ALREADY_PREDICTED',
      lockLabel: `Locked • Submitted (${existingPrediction.bucket})`,
      existingPrediction,
    };
  }

  return {
    isLocked: false,
    lockState: 'OPEN',
    lockLabel: `Open • Over ${targetOver} Not Started`,
    existingPrediction: null,
  };
}
