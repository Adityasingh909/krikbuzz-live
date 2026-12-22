import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AUTH_CHANGED_EVENT,
  buildMatchWebSocketUrl,
  fetchMatchBalls,
  fetchMatchById,
  getStoredAuth,
} from '../services/api';
import { applyBallEventToLiveState } from '../utils/scoreboardState';

const WS_AUTH_PROTOCOL = 'krikbuzz-auth';
const MAX_RECONNECT_DELAY_MS = 10000;

/**
 * Reusable realtime match scoreboard hook:
 * - Fetches initial authoritative match & delivery history via REST.
 * - Connects to `/ws?matchId=<id>&since=<lastSeq>` when authenticated.
 * - Updates scoreboard projection on validated events while preserving backend truth.
 * - Ignores duplicates, detects sequence gaps, triggers replay, and reconnects safely.
 */
export function useMatchSocket(matchId = 'demo') {
  const [liveState, setLiveState] = useState({
    match: null,
    balls: [],
    lastSeq: 0,
  });
  const [loading, setLoading] = useState(() => Boolean(matchId));
  const [error, setError] = useState('');
  const [wsStatus, setWsStatus] = useState('idle');
  const [wsError, setWsError] = useState('');
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [token, setToken] = useState(() => getStoredAuth().token);

  const liveStateRef = useRef({
    match: null,
    balls: [],
    lastSeq: 0,
  });
  const lastSeqRef = useRef(0);
  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const reconnectAttemptsRef = useRef(0);
  const isConnectingRef = useRef(false);
  const disposedRef = useRef(false);
  const manualTriggerRef = useRef(null);

  useEffect(() => {
    const syncAuth = () => {
      setToken(getStoredAuth().token);
    };
    window.addEventListener(AUTH_CHANGED_EVENT, syncAuth);
    window.addEventListener('storage', syncAuth);
    return () => {
      window.removeEventListener(AUTH_CHANGED_EVENT, syncAuth);
      window.removeEventListener('storage', syncAuth);
    };
  }, []);

  const syncFromRest = useCallback(async () => {
    if (!matchId) {
      return;
    }

    const [matchRes, ballsRes] = await Promise.all([
      fetchMatchById(matchId),
      fetchMatchBalls(matchId, 0),
    ]);

    if (disposedRef.current) {
      return;
    }

    const balls = Array.isArray(ballsRes?.balls) ? ballsRes.balls : [];
    const maxSeq = balls.length > 0 ? balls[balls.length - 1].seq : 0;

    const nextState = {
      match: matchRes?.match || null,
      balls,
      lastSeq: maxSeq,
    };

    liveStateRef.current = nextState;
    lastSeqRef.current = maxSeq;
    setLiveState(nextState);
    setError('');
  }, [matchId]);

  useEffect(() => {
    disposedRef.current = false;
    lastSeqRef.current = 0;
    reconnectAttemptsRef.current = 0;
    liveStateRef.current = { match: null, balls: [], lastSeq: 0 };

    if (!matchId) {
      return () => {
        disposedRef.current = true;
      };
    }

    let cancelled = false;

    Promise.resolve()
      .then(() => {
        if (!cancelled) {
          setLoading(true);
          setError('');
          setWsError('');
          setReconnectAttempt(0);
        }
        return syncFromRest();
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err?.response?.data?.error ||
              err?.message ||
              'Failed to load match scoreboard'
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
      disposedRef.current = true;
    };
  }, [matchId, syncFromRest]);

  const matchStatus = liveState.match?.status;

  useEffect(() => {
    if (!matchId || loading || error || !token) {
      manualTriggerRef.current = null;
      return undefined;
    }

    // Completed matches remain readable via REST without keeping an open socket.
    if (matchStatus === 'COMPLETED' && matchId !== 'demo') {
      manualTriggerRef.current = null;
      return undefined;
    }

    let closedIntentionally = false;
    let resyncInFlight = false;

    function clearReconnectTimer() {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
    }

    function scheduleReconnect(delayMs) {
      if (closedIntentionally || disposedRef.current) {
        return;
      }
      if (reconnectTimerRef.current !== null || isConnectingRef.current) {
        return;
      }
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        connect();
      }, delayMs);
    }

    function triggerImmediateReconnect(reason = 'manual') {
      if (closedIntentionally || disposedRef.current) {
        return;
      }
      if (isConnectingRef.current && reason !== 'manual') {
        return;
      }

      clearReconnectTimer();
      const activeSocket = wsRef.current;
      if (activeSocket) {
        activeSocket.onopen = null;
        activeSocket.onmessage = null;
        activeSocket.onerror = null;
        activeSocket.onclose = null;
        activeSocket.close(1000, 'Reconnect requested');
        wsRef.current = null;
      }

      isConnectingRef.current = false;
      reconnectAttemptsRef.current = 0;
      setReconnectAttempt(0);
      setWsStatus('reconnecting');
      connect();
    }

    function triggerRestSync() {
      if (resyncInFlight || closedIntentionally || disposedRef.current) {
        return;
      }
      resyncInFlight = true;
      syncFromRest()
        .catch(() => {})
        .finally(() => {
          resyncInFlight = false;
        });
    }

    function connect() {
      if (closedIntentionally || disposedRef.current || isConnectingRef.current) {
        return;
      }

      const existing = wsRef.current;
      if (
        existing &&
        (existing.readyState === WebSocket.OPEN ||
          existing.readyState === WebSocket.CONNECTING)
      ) {
        return;
      }

      isConnectingRef.current = true;
      const nextStatus =
        reconnectAttemptsRef.current > 0 ? 'reconnecting' : 'connecting';
      Promise.resolve().then(() => {
        if (!closedIntentionally && !disposedRef.current) {
          setWsStatus(nextStatus);
        }
      });

      const wsUrl = buildMatchWebSocketUrl(matchId, lastSeqRef.current);
      const socket = new WebSocket(wsUrl, [WS_AUTH_PROTOCOL, token]);
      wsRef.current = socket;

      socket.onopen = () => {
        isConnectingRef.current = false;
        if (closedIntentionally || disposedRef.current) {
          socket.close();
          return;
        }
        reconnectAttemptsRef.current = 0;
        setReconnectAttempt(0);
        setWsError('');
        setWsStatus('connected');
      };

      socket.onmessage = (messageEvent) => {
        let parsed;
        try {
          parsed = JSON.parse(messageEvent.data);
        } catch {
          return;
        }

        const outcome = applyBallEventToLiveState(
          liveStateRef.current,
          parsed
        );

        if (outcome.accepted) {
          liveStateRef.current = outcome.next;
          lastSeqRef.current = outcome.next.lastSeq;
          setLiveState(outcome.next);
        }

        if (outcome.needsResync || outcome.needsResetSync) {
          triggerRestSync();
        } else if (outcome.needsReplay) {
          triggerImmediateReconnect('gap');
        }
      };

      socket.onerror = () => {
        if (!closedIntentionally && !disposedRef.current) {
          setWsError('Live WebSocket connection interrupted.');
          setWsStatus('reconnecting');
        }
      };

      socket.onclose = (closeEvent) => {
        isConnectingRef.current = false;
        if (wsRef.current === socket) {
          wsRef.current = null;
        }

        if (closedIntentionally || disposedRef.current) {
          setWsStatus('disconnected');
          return;
        }

        // Code 1008 / 401 policy failure shouldn't spin infinitely.
        if (closeEvent.code === 1008) {
          setWsError(closeEvent.reason || 'WebSocket connection closed by server.');
          setWsStatus('disconnected');
          return;
        }

        const attempt = reconnectAttemptsRef.current;
        reconnectAttemptsRef.current = attempt + 1;
        setReconnectAttempt(attempt + 1);
        setWsStatus('reconnecting');

        const delay = Math.min(1000 * 2 ** attempt, MAX_RECONNECT_DELAY_MS);
        scheduleReconnect(delay);
      };
    }

    manualTriggerRef.current = () => triggerImmediateReconnect('manual');
    connect();

    return () => {
      closedIntentionally = true;
      isConnectingRef.current = false;
      manualTriggerRef.current = null;
      clearReconnectTimer();
      const socket = wsRef.current;
      if (socket) {
        socket.onopen = null;
        socket.onmessage = null;
        socket.onerror = null;
        socket.onclose = null;
        socket.close(1000, 'Component unmounted');
        wsRef.current = null;
      }
    };
  }, [matchId, token, loading, error, matchStatus, syncFromRest]);

  const reconnect = useCallback(() => {
    if (manualTriggerRef.current) {
      manualTriggerRef.current();
    } else {
      syncFromRest().catch(() => {});
    }
  }, [syncFromRest]);

  const effectiveLoading = matchId ? loading : false;
  const effectiveWsStatus = !token
    ? 'unauthenticated'
    : matchStatus === 'COMPLETED' && matchId !== 'demo'
      ? 'disconnected'
      : wsStatus;

  return {
    match: liveState.match,
    balls: liveState.balls,
    lastSeq: liveState.lastSeq,
    loading: effectiveLoading,
    error,
    wsStatus: effectiveWsStatus,
    wsError,
    reconnectAttempt,
    isAuthenticated: Boolean(token),
    refresh: syncFromRest,
    reconnect,
  };
}

export default useMatchSocket;
