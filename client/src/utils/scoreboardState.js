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

/**
 * Applies a server-committed WebSocket `ball` event onto existing client state.
 * - Ignores malformed, wrong-match, or duplicate/stale events (`seq <= lastSeq`).
 * - Detects sequence gaps (`seq > lastSeq + 1`) without advancing `lastSeq`,
 *   requesting replay from the last processed seq.
 * - Requests authoritative REST resync on innings transitions or demo rollover.
 */
export function applyBallEventToLiveState(current, event) {
  if (!isValidBallEvent(event)) {
    return {
      next: current,
      accepted: false,
      needsReplay: false,
      needsResync: false,
      needsResetSync: false,
    };
  }

  if (!current.match || event.matchId !== current.match.id) {
    return {
      next: current,
      accepted: false,
      needsReplay: false,
      needsResync: false,
      needsResetSync: false,
    };
  }

  // Handle demo exhibition reset cleanly when seq restarts at 1 after >1.
  if (event.seq === 1 && current.lastSeq > 1 && event.innings === 1) {
    return {
      next: current,
      accepted: false,
      needsReplay: false,
      needsResync: false,
      needsResetSync: true,
    };
  }

  // Duplicate or stale out-of-order frame (`seq <= lastSeq`) -> ignore safely.
  if (event.seq <= current.lastSeq) {
    return {
      next: current,
      accepted: false,
      needsReplay: false,
      needsResync: false,
      needsResetSync: false,
    };
  }

  // Missing sequence gap (`seq > lastSeq + 1`) -> do NOT advance `lastSeq`; request replay.
  if (event.seq > current.lastSeq + 1) {
    return {
      next: current,
      accepted: false,
      needsReplay: true,
      needsResync: false,
      needsResetSync: false,
    };
  }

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
      : [...current.balls, event];

    return {
      next: {
        ...current,
        balls: nextBalls,
        lastSeq: event.seq,
      },
      accepted: true,
      needsReplay: false,
      needsResync: true,
      needsResetSync: false,
    };
  }

  const totalRuns = (currentState.totalRuns || 0) + event.totalRuns;
  const wickets = (currentState.wickets || 0) + (event.wicket ? 1 : 0);
  const legalBalls = (currentState.legalBalls || 0) + (event.legal ? 1 : 0);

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
    : [...current.balls, event];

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
    needsReplay: false,
    needsResync: false,
    needsResetSync: false,
  };
}
