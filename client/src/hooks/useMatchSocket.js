import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AUTH_CHANGED_EVENT,
  buildMatchWebSocketUrl,
  fetchMatchBalls,
  fetchMatchById,
  getStoredAuth,
} from '../services/api';
import {
  applyBallEventToLiveState,
  applyCommentaryEventToBalls,
} from '../utils/scoreboardState';

const WS_AUTH_PROTOCOL = 'krikbuzz-auth';
const MAX_RECONNECT_DELAY_MS = 10000;

/**
 * Single shared WebSocket + REST sync hook per match:
 * - Fetches initial authoritative match & delivery history (including AI commentary states).
 * - Connects ONE `/ws?matchId=<id>&since=<lastSeq>` socket when authenticated.
 * - Handles `ball`, `commentary`, `commentary_status`, `chat`, and `prediction_update` frames.
 * - Deduplicates deliveries, detects sequence gaps, replays missed balls, and reconnects cleanly.
 */
export function useMatchSocket(matchId = 'demo', callbacks = {}) {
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
  const [wsConnectCount, setWsConnectCount] = useState(0);
  const [auth, setAuth] = useState(() => getStoredAuth());
  const token = auth.token;
  const user = auth.user;

  const liveStateRef = useRef({
    match: null,
    balls: [],
    lastSeq: 0,
  });
  const lastSeqRef = useRef(0);
  const pendingCommentaryCacheRef = useRef(new Map());
  const wsRef = useRef(null);
  const reconnectTimerRef = useRef(null);
  const reconnectAttemptsRef = useRef(0);
  const isConnectingRef = useRef(false);
  const disposedRef = useRef(false);
  const manualTriggerRef = useRef(null);

  const onChatMessageRef = useRef(callbacks.onChatMessage);
  const onPredictionUpdateRef = useRef(callbacks.onPredictionUpdate);

  useEffect(() => {
    onChatMessageRef.current = callbacks.onChatMessage;
    onPredictionUpdateRef.current = callbacks.onPredictionUpdate;
  }, [callbacks.onChatMessage, callbacks.onPredictionUpdate]);

  useEffect(() => {
    const syncAuth = () => {
      setAuth(getStoredAuth());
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

    const cache = pendingCommentaryCacheRef.current;
    const rawBalls = Array.isArray(ballsRes?.balls) ? ballsRes.balls : [];
    const mergedBalls = rawBalls.map((ball) => {
      const cached = cache.get(ball.seq);
      if (cached && ball.aiCommentary?.status !== 'READY') {
        return {
          ...ball,
          aiCommentary: cached,
        };
      }
      if (ball.aiCommentary?.status === 'READY') {
        cache.set(ball.seq, ball.aiCommentary);
      }
      return ball;
    });

    const maxSeq =
      mergedBalls.length > 0 ? mergedBalls[mergedBalls.length - 1].seq : 0;

    const nextState = {
      match: matchRes?.match || null,
      balls: mergedBalls,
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
    pendingCommentaryCacheRef.current = new Map();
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
          setWsConnectCount(0);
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
        .then(() => {
          onPredictionUpdateRef.current?.({ type: 'resync' });
        })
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
        setWsConnectCount((c) => c + 1);
      };

      socket.onmessage = (messageEvent) => {
        let parsed;
        try {
          parsed = JSON.parse(messageEvent.data);
        } catch {
          return;
        }

        if (!parsed || typeof parsed !== 'object') {
          return;
        }

        if (parsed.type === 'chat' && parsed.message) {
          onChatMessageRef.current?.(parsed.message);
          return;
        }

        if (
          parsed.type === 'commentary' ||
          parsed.type === 'commentary_status'
        ) {
          const updated = applyCommentaryEventToBalls(
            liveStateRef.current.balls,
            parsed,
            pendingCommentaryCacheRef.current
          );
          if (updated.changed) {
            const nextState = {
              ...liveStateRef.current,
              balls: updated.balls,
            };
            liveStateRef.current = nextState;
            setLiveState(nextState);
          }
          return;
        }

        if (parsed.type === 'prediction_update') {
          onPredictionUpdateRef.current?.(parsed);
          return;
        }

        const outcome = applyBallEventToLiveState(
          liveStateRef.current,
          parsed,
          pendingCommentaryCacheRef.current
        );

        if (outcome.accepted) {
          liveStateRef.current = outcome.next;
          lastSeqRef.current = outcome.next.lastSeq;
          setLiveState(outcome.next);
          if (outcome.overCompleted) {
            onPredictionUpdateRef.current?.({ type: 'over_completed' });
          }
        }

        if (outcome.needsResync || outcome.needsResetSync) {
          if (outcome.needsResetSync) {
            pendingCommentaryCacheRef.current.clear();
          }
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
    wsConnectCount,
    isAuthenticated: Boolean(token),
    currentUser: user,
    refresh: syncFromRest,
    reconnect,
  };
}

export default useMatchSocket;
