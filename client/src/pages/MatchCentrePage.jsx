import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  Clock,
  Loader2,
  Radio,
  RefreshCw,
  RotateCw,
  Sparkles,
  Timer,
  Trophy,
  Wifi,
  WifiOff,
} from 'lucide-react';
import AskMatchPanel from '../components/AskMatchPanel';
import BallBadge from '../components/BallBadge';
import FanChatPanel from '../components/FanChatPanel';
import LeaderboardCard from '../components/LeaderboardCard';
import LiveBadge from '../components/LiveBadge';
import PredictionPanel from '../components/PredictionPanel';
import { useMatchSocket } from '../hooks/useMatchSocket';
import {
  askMatchAssistant,
  fetchMatchChatHistory,
  fetchMatchLeaderboard,
  fetchMatchPredictions,
  fetchMatches,
  postMatchChatMessage,
  submitMatchPrediction,
} from '../services/api';
import { formatBallBadge, mergeChatMessages } from '../utils/scoreboardState';

function formatDeliveryHeadline(ball) {
  if (ball.wicket) {
    return `WICKET${ball.wicketType ? ` (${ball.wicketType})` : ''} — ${
      ball.totalRuns
    } run${ball.totalRuns === 1 ? '' : 's'}`;
  }
  if (ball.extraType === 'WIDE') {
    return `Wide ball — ${ball.extras} extra${ball.extras === 1 ? '' : 's'}`;
  }
  if (ball.extraType === 'NO_BALL') {
    return `No-ball — ${ball.batterRuns} off bat + ${ball.extras} extra`;
  }
  if (ball.extraType === 'BYE' || ball.extraType === 'LEG_BYE') {
    return `${ball.extraType.replace('_', ' ')} — ${ball.extras} run${
      ball.extras === 1 ? '' : 's'
    }`;
  }
  if (ball.batterRuns === 6) {
    return 'SIX! Dispatched cleanly over the rope';
  }
  if (ball.batterRuns === 4) {
    return 'FOUR! Driven crisply to the boundary';
  }
  if (ball.totalRuns === 0) {
    return 'Dot ball — tight line and length';
  }
  return `${ball.totalRuns} run${ball.totalRuns === 1 ? '' : 's'} taken`;
}

function getCommentaryStatusMeta(aiCommentary) {
  const status = aiCommentary?.status || 'PENDING';
  if (status === 'READY' && aiCommentary?.content) {
    return {
      status: 'READY',
      badge: 'AI Ready',
      badgeClasses: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300',
      text: aiCommentary.content,
      textClasses: 'text-slate-100',
    };
  }
  if (status === 'PROCESSING') {
    return {
      status: 'PROCESSING',
      badge: 'AI Generating…',
      badgeClasses: 'border-amber-400/35 bg-amber-400/15 text-amber-300',
      text: 'Generating AI commentary… Official delivery recorded above.',
      textClasses: 'text-slate-300 italic',
    };
  }
  if (status === 'FAILED') {
    return {
      status: 'FAILED',
      badge: 'AI Failed',
      badgeClasses: 'border-rose-400/35 bg-rose-500/15 text-rose-200',
      text: 'AI commentary could not be generated for this delivery.',
      textClasses: 'text-rose-200/80',
    };
  }
  return {
    status: 'PENDING',
    badge: 'AI Pending',
    badgeClasses: 'border-sky-400/35 bg-sky-500/15 text-sky-200',
    text: 'AI commentary queued — live scoreboard updated immediately.',
    textClasses: 'text-slate-400 italic',
  };
}

function ConnectionStatusBadge({
  wsStatus,
  lastSeq,
  reconnectAttempt,
  isAuthenticated,
  onReconnect,
}) {
  if (wsStatus === 'connected') {
    return (
      <span
        data-testid="ws-status-badge"
        className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300"
      >
        <Wifi className="h-3.5 w-3.5" aria-hidden="true" />
        Live Connected (seq {lastSeq})
      </span>
    );
  }

  if (wsStatus === 'reconnecting' || wsStatus === 'connecting') {
    return (
      <span
        data-testid="ws-status-badge"
        className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-400/15 px-3 py-1 text-xs font-semibold text-amber-300"
      >
        <Radio className="h-3.5 w-3.5 animate-pulse" aria-hidden="true" />
        {wsStatus === 'reconnecting'
          ? `Reconnecting${reconnectAttempt > 0 ? ` (#${reconnectAttempt})` : ''}…`
          : 'Connecting WS…'}
      </span>
    );
  }

  if (!isAuthenticated) {
    return (
      <Link
        to="/login"
        data-testid="ws-status-badge"
        className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-400/10 px-3 py-1 text-xs font-semibold text-amber-300 transition hover:bg-amber-400/20"
      >
        <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
        Disconnected • Sign in for Live WS
      </Link>
    );
  }

  return (
    <button
      type="button"
      onClick={onReconnect}
      data-testid="ws-status-badge"
      className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/35 bg-rose-500/10 px-3 py-1 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/20"
    >
      <WifiOff className="h-3.5 w-3.5" aria-hidden="true" />
      Disconnected • Reconnect
    </button>
  );
}

export default function MatchCentrePage() {
  const { matchId } = useParams();
  const navigate = useNavigate();
  const activeMatchId = matchId || 'demo';

  const [matchesList, setMatchesList] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [leaderboardLoading, setLeaderboardLoading] = useState(false);
  const [leaderboardError, setLeaderboardError] = useState('');
  const [myPredictions, setMyPredictions] = useState([]);
  const [predictionsLoading, setPredictionsLoading] = useState(false);
  const [predictionsError, setPredictionsError] = useState('');
  const [engagementNonce, setEngagementNonce] = useState(0);

  const [chatState, setChatState] = useState({
    matchId: '',
    messages: [],
    hasMore: false,
    nextCursor: null,
    error: '',
  });
  const [chatLoading, setChatLoading] = useState(false);
  const [chatLoadingMore, setChatLoadingMore] = useState(false);
  const [chatReloadNonce, setChatReloadNonce] = useState(0);

  const handleIncomingChatMessage = useCallback(
    (incomingMessage) => {
      if (!incomingMessage || !incomingMessage.id) {
        return;
      }
      setChatState((prev) => ({
        ...prev,
        matchId: activeMatchId,
        messages: mergeChatMessages(
          prev.matchId === activeMatchId ? prev.messages : [],
          incomingMessage
        ),
      }));
    },
    [activeMatchId]
  );

  const handlePredictionUpdate = useCallback(() => {
    setEngagementNonce((n) => n + 1);
  }, []);

  const {
    match,
    balls,
    lastSeq,
    loading,
    error,
    wsStatus,
    wsError,
    reconnectAttempt,
    wsConnectCount,
    isAuthenticated,
    currentUser,
    refresh,
    reconnect,
  } = useMatchSocket(activeMatchId, {
    onChatMessage: handleIncomingChatMessage,
    onPredictionUpdate: handlePredictionUpdate,
  });

  useEffect(() => {
    let active = true;
    fetchMatches()
      .then((data) => {
        if (active && Array.isArray(data?.matches)) {
          setMatchesList(data.matches);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const hasMatch = Boolean(match);
  const matchStatus = match?.status || '';
  const currentInningsNumber = match?.state?.innings || match?.currentInnings || 1;
  const currentInnings =
    match?.innings?.find((inn) => inn.inningsNumber === currentInningsNumber) ||
    match?.innings?.[0];
  const legalBallsCount = match?.state?.legalBalls ?? 0;
  const completedOversCount = Math.floor(legalBallsCount / 6);
  const currentOverStarted = balls.some(
    (b) =>
      b.innings === currentInningsNumber && b.overNumber >= completedOversCount
  );
  const nextOpenOver = Math.min(
    20,
    completedOversCount + 1 + (currentOverStarted ? 1 : 0)
  );
  const recentBalls = balls.slice(-6);
  const reverseBalls = [...balls].reverse().slice(0, 30);
  const isCompleted = match?.status === 'COMPLETED';
  const isEmptyMatch = !loading && !error && Boolean(match) && balls.length === 0;

  useEffect(() => {
    if (!hasMatch || loading || error) {
      return undefined;
    }

    let active = true;

    Promise.resolve()
      .then(() => {
        if (active) {
          setChatLoading(true);
        }
        return fetchMatchChatHistory(activeMatchId, { limit: 50 });
      })
      .then((data) => {
        if (!active) {
          return;
        }
        const fetched = Array.isArray(data?.messages) ? data.messages : [];
        setChatState((prev) => ({
          matchId: activeMatchId,
          messages: mergeChatMessages(
            prev.matchId === activeMatchId ? prev.messages : [],
            fetched
          ),
          hasMore: Boolean(data?.pagination?.hasMore),
          nextCursor: data?.pagination?.nextCursor || null,
          error: '',
        }));
      })
      .catch((err) => {
        if (!active) {
          return;
        }
        setChatState((prev) => ({
          matchId: activeMatchId,
          messages: prev.matchId === activeMatchId ? prev.messages : [],
          hasMore: prev.matchId === activeMatchId ? prev.hasMore : false,
          nextCursor: prev.matchId === activeMatchId ? prev.nextCursor : null,
          error:
            err?.response?.data?.error ||
            err?.message ||
            'Unable to load chat history',
        }));
      })
      .finally(() => {
        if (active) {
          setChatLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [activeMatchId, hasMatch, loading, error, wsConnectCount, chatReloadNonce]);

  useEffect(() => {
    if (!hasMatch || loading || error) {
      return undefined;
    }

    let active = true;

    Promise.resolve()
      .then(() => {
        if (active) {
          setLeaderboardLoading(true);
          if (isAuthenticated) {
            setPredictionsLoading(true);
          } else {
            setMyPredictions([]);
            setPredictionsError('');
          }
        }

        const boardPromise = fetchMatchLeaderboard(activeMatchId)
          .then((data) => {
            if (active) {
              setLeaderboard(Array.isArray(data?.leaderboard) ? data.leaderboard : []);
              setLeaderboardError('');
            }
          })
          .catch((err) => {
            if (active) {
              setLeaderboardError(
                err?.response?.data?.error || err?.message || 'Unable to load leaderboard'
              );
            }
          });

        const predPromise = isAuthenticated
          ? fetchMatchPredictions(activeMatchId)
              .then((data) => {
                if (active) {
                  setMyPredictions(
                    Array.isArray(data?.predictions) ? data.predictions : []
                  );
                  setPredictionsError('');
                }
              })
              .catch((err) => {
                if (active) {
                  setPredictionsError(
                    err?.response?.data?.error ||
                      err?.message ||
                      'Unable to load predictions'
                  );
                }
              })
          : Promise.resolve();

        return Promise.all([boardPromise, predPromise]);
      })
      .finally(() => {
        if (active) {
          setLeaderboardLoading(false);
          setPredictionsLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, [
    activeMatchId,
    completedOversCount,
    currentInningsNumber,
    matchStatus,
    isAuthenticated,
    engagementNonce,
    wsConnectCount,
    loading,
    error,
    hasMatch,
  ]);

  async function handlePredictionSubmit(payload) {
    const res = await submitMatchPrediction(activeMatchId, payload);
    setEngagementNonce((n) => n + 1);
    return res;
  }

  async function handleSendChat(text) {
    const res = await postMatchChatMessage(activeMatchId, text);
    if (res?.message) {
      handleIncomingChatMessage(res.message);
    }
    return res;
  }

  async function handleLoadOlderChat() {
    const cursor = chatState.matchId === activeMatchId ? chatState.nextCursor : null;
    if (!cursor || chatLoadingMore) {
      return;
    }
    setChatLoadingMore(true);
    try {
      const data = await fetchMatchChatHistory(activeMatchId, {
        limit: 50,
        before: cursor,
      });
      const older = Array.isArray(data?.messages) ? data.messages : [];
      setChatState((prev) => ({
        matchId: activeMatchId,
        messages: mergeChatMessages(
          older,
          prev.matchId === activeMatchId ? prev.messages : []
        ),
        hasMore: Boolean(data?.pagination?.hasMore),
        nextCursor: data?.pagination?.nextCursor || null,
        error: '',
      }));
    } catch (err) {
      setChatState((prev) => ({
        ...prev,
        matchId: activeMatchId,
        error:
          err?.response?.data?.error ||
          err?.message ||
          'Unable to load earlier messages',
      }));
    } finally {
      setChatLoadingMore(false);
    }
  }

  async function handleAskMatch(question) {
    return askMatchAssistant(activeMatchId, question);
  }

  return (
    <div className="space-y-6">
      {/* Match Switcher + Realtime Connection Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 gap-2 overflow-x-auto pb-1">
          {matchesList.map((item) => {
            const isSelected = item.id === activeMatchId;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigate(`/matches/${item.id}`)}
                className={[
                  'flex shrink-0 items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold transition sm:text-sm',
                  isSelected
                    ? 'border-amber-400/60 bg-amber-400/15 text-amber-200'
                    : 'border-white/10 bg-navy-900 text-slate-300 hover:border-white/25 hover:text-white',
                ].join(' ')}
              >
                <span className="max-w-48 truncate sm:max-w-none">{item.title}</span>
                <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-200">
                  {item.status}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ConnectionStatusBadge
            wsStatus={wsStatus}
            lastSeq={lastSeq}
            reconnectAttempt={reconnectAttempt}
            isAuthenticated={isAuthenticated}
            onReconnect={reconnect}
          />

          <button
            type="button"
            onClick={() => {
              refresh().catch(() => {});
              setEngagementNonce((n) => n + 1);
              setChatReloadNonce((n) => n + 1);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-navy-900 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-amber-400/40 hover:text-white"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Sync
          </button>
        </div>
      </div>

      {/* Loading State */}
      {loading && (
        <div
          data-testid="match-loading"
          className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-white/10 bg-navy-900 px-6 py-12 text-center"
        >
          <Loader2 className="h-7 w-7 animate-spin text-amber-400" />
          <div>
            <p className="font-display text-base font-bold text-white">
              Loading Match Centre
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Fetching authoritative match state and ball history…
            </p>
          </div>
        </div>
      )}

      {/* Error State */}
      {!loading && error && (
        <div
          role="alert"
          data-testid="match-error"
          className="flex flex-col gap-3 rounded-2xl border border-rose-400/40 bg-rose-500/10 p-5 sm:flex-row sm:items-center sm:justify-between"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
            <div>
              <p className="font-display text-sm font-bold text-rose-100">
                Unable to load match data
              </p>
              <p className="mt-0.5 text-xs text-rose-200/90">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => refresh().catch(() => {})}
            className="inline-flex w-fit items-center gap-1.5 rounded-xl bg-rose-500/20 px-3.5 py-2 text-xs font-semibold text-rose-100 ring-1 ring-rose-400/40 transition hover:bg-rose-500/30"
          >
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {/* WebSocket Reconnecting / Error Notice */}
      {!loading && !error && wsError && wsStatus !== 'connected' && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-2.5 text-xs text-amber-200"
        >
          <span>{wsError}</span>
          {isAuthenticated && (
            <button
              type="button"
              onClick={reconnect}
              className="font-semibold text-amber-300 underline-offset-2 hover:underline"
            >
              Reconnect now
            </button>
          )}
        </div>
      )}

      {/* Active Match Content */}
      {!loading && !error && match && (
        <>
          {/* Completed Match Banner */}
          {isCompleted && (
            <div
              data-testid="match-completed-banner"
              className="flex flex-col gap-2 rounded-2xl border border-amber-400/50 bg-gradient-to-r from-amber-400/15 via-amber-500/10 to-navy-900 p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 text-amber-300">
                  <Trophy className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="font-display text-sm font-bold text-amber-200 uppercase">
                    Match Completed
                  </p>
                  <p className="text-xs text-slate-300">
                    Final scoreboard: {match.state?.totalRuns ?? 0}/
                    {match.state?.wickets ?? 0} in {match.state?.overs || '0.0'}{' '}
                    overs (RR {Number(match.state?.runRate || 0).toFixed(2)})
                  </p>
                </div>
              </div>
              <span className="inline-flex w-fit items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                Final Result
              </span>
            </div>
          )}

          {/* Main Broadcast Scoreboard */}
          <section className="rounded-2xl border border-amber-400/30 bg-gradient-to-br from-navy-900 to-navy-800 p-4 shadow-xl sm:p-6">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <LiveBadge status={match.status} />
                  <span className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] font-semibold text-slate-200 uppercase">
                    Innings {currentInningsNumber}
                  </span>
                </div>
                <h1 className="mt-2 font-display text-xl font-bold text-white sm:text-3xl">
                  {match.title}
                </h1>
              </div>

              <div className="flex gap-2.5 sm:gap-3">
                <div className="rounded-xl border border-white/10 bg-navy-950/70 px-3 py-2 text-center sm:px-3.5">
                  <p className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                    Run Rate
                  </p>
                  <p
                    data-testid="scoreboard-run-rate"
                    className="font-display text-base font-bold text-emerald-300 sm:text-lg"
                  >
                    {Number(match.state?.runRate || 0).toFixed(2)}
                  </p>
                </div>
                <div className="rounded-xl border border-amber-400/30 bg-navy-950/70 px-3 py-2 text-center sm:px-3.5">
                  <p className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                    Legal Balls
                  </p>
                  <p
                    data-testid="scoreboard-legal-balls"
                    className="font-display text-base font-bold text-amber-300 sm:text-lg"
                  >
                    {match.state?.legalBalls ?? 0}
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-400/30 bg-navy-950/80 px-4 py-3.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold tracking-wider text-emerald-300 uppercase">
                    Batting Team
                  </p>
                  <p className="truncate font-display text-lg font-bold text-white sm:text-xl">
                    {currentInnings?.battingTeam || 'Team A'}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p
                    data-testid="scoreboard-score"
                    className="font-display text-3xl font-bold text-white sm:text-4xl"
                  >
                    {match.state?.totalRuns ?? 0}/{match.state?.wickets ?? 0}
                  </p>
                  <p
                    data-testid="scoreboard-overs"
                    className="text-xs text-slate-400 sm:text-sm"
                  >
                    {match.state?.overs || '0.0'} Overs
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-navy-950/40 px-4 py-3.5">
                <div className="min-w-0">
                  <p className="text-xs font-semibold tracking-wider text-slate-400 uppercase">
                    Bowling Team
                  </p>
                  <p className="truncate font-display text-lg font-bold text-slate-200 sm:text-xl">
                    {currentInnings?.bowlingTeam || 'Team B'}
                  </p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="font-display text-base font-semibold text-slate-300 sm:text-lg">
                    {currentInnings?.status || match.status}
                  </p>
                  <p className="text-xs text-slate-400">Seq #{lastSeq}</p>
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-col gap-3 border-t border-white/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="flex items-center gap-2 text-xs font-semibold text-amber-300 sm:text-sm">
                <Timer className="h-4 w-4 shrink-0" aria-hidden="true" />
                {balls.length} committed deliver{balls.length === 1 ? 'y' : 'ies'}{' '}
                synced
              </p>
              <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                <span className="shrink-0 text-xs font-medium text-slate-400 uppercase">
                  Last 6:
                </span>
                {recentBalls.length === 0 ? (
                  <span className="text-xs text-slate-500">
                    Waiting for opening ball…
                  </span>
                ) : (
                  recentBalls.map((ball) => (
                    <BallBadge key={ball.seq} ball={formatBallBadge(ball)} />
                  ))
                )}
              </div>
            </div>
          </section>

          {/* Main Interactive Broadcast Grid */}
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Left Column: Ball-by-Ball AI Commentary Timeline + Ask Match AI */}
            <div className="space-y-6 lg:col-span-7">
              <AskMatchPanel
                isAuthenticated={isAuthenticated}
                onAskMatch={handleAskMatch}
              />

              <section
                aria-labelledby="ball-timeline-heading"
                className="rounded-2xl border border-white/10 bg-navy-900 p-4 sm:p-5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles
                      className="h-4 w-4 text-amber-300"
                      aria-hidden="true"
                    />
                    <h2
                      id="ball-timeline-heading"
                      className="font-display text-base font-bold text-white"
                    >
                      Ball-by-Ball &amp; AI Commentary
                    </h2>
                  </div>
                  <span className="text-xs text-slate-400">
                    Latest deliveries
                  </span>
                </div>

                {isEmptyMatch ? (
                  <div
                    data-testid="empty-match-state"
                    className="mt-4 rounded-xl border border-dashed border-white/15 bg-navy-950/60 p-6 text-center"
                  >
                    <p className="font-display text-sm font-semibold text-white">
                      No deliveries recorded yet
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      The match is initialized at 0/0 (0.0). Ball-by-ball updates
                      and AI commentary will stream automatically once deliveries begin.
                    </p>
                  </div>
                ) : (
                  <div className="mt-4 space-y-3">
                    {reverseBalls.map((ball) => {
                      const commentary = getCommentaryStatusMeta(
                        ball.aiCommentary
                      );
                      return (
                        <div
                          key={ball.seq}
                          data-testid={`ball-row-${ball.seq}`}
                          className="flex items-start gap-3 rounded-xl border border-white/5 bg-navy-950/65 p-3.5"
                        >
                          <div className="flex flex-col items-center gap-1">
                            <span className="text-xs font-bold text-amber-300">
                              {ball.overNumber}.{ball.delivery}
                            </span>
                            <BallBadge ball={formatBallBadge(ball)} />
                          </div>

                          <div className="min-w-0 flex-1 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-sm font-semibold text-white">
                                {formatDeliveryHeadline(ball)}
                              </p>
                              <span
                                data-testid={`ball-commentary-status-${ball.seq}`}
                                data-commentary-status={commentary.status}
                                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${commentary.badgeClasses}`}
                              >
                                {commentary.status === 'PENDING' ||
                                commentary.status === 'PROCESSING' ? (
                                  <Clock className="h-2.5 w-2.5" aria-hidden="true" />
                                ) : (
                                  <Bot className="h-2.5 w-2.5" aria-hidden="true" />
                                )}
                                {commentary.badge}
                              </span>
                            </div>

                            {(ball.batterName || ball.bowlerName) && (
                              <p className="text-xs text-slate-300">
                                {ball.bowlerName || 'Bowler'} to{' '}
                                <span className="font-semibold text-amber-200">
                                  {ball.batterName || 'Batter'}
                                </span>
                              </p>
                            )}

                            <p
                              data-testid={`ball-commentary-text-${ball.seq}`}
                              className={`rounded-lg border border-white/5 bg-navy-900/70 px-2.5 py-1.5 text-xs leading-relaxed ${commentary.textClasses}`}
                            >
                              {commentary.text}
                            </p>

                            <p className="text-[11px] text-slate-400">
                              Seq #{ball.seq} • Innings {ball.innings} •{' '}
                              {ball.legal
                                ? 'Legal delivery'
                                : 'Illegal / Extra ball'}
                            </p>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </div>

            {/* Right Sidebar: Chat + Over Predictions + Leaderboard + Innings Summary */}
            <aside className="space-y-6 lg:col-span-5">
              <FanChatPanel
                messages={chatState.matchId === activeMatchId ? chatState.messages : []}
                loading={chatLoading}
                loadingMore={chatLoadingMore}
                hasMore={chatState.matchId === activeMatchId ? chatState.hasMore : false}
                loadError={chatState.matchId === activeMatchId ? chatState.error : ''}
                wsStatus={wsStatus}
                isAuthenticated={isAuthenticated}
                currentUserId={currentUser?.id || null}
                onSendMessage={handleSendChat}
                onLoadMore={handleLoadOlderChat}
                onRetryHistory={() => setChatReloadNonce((n) => n + 1)}
              />

              <PredictionPanel
                matchStatus={match.status}
                currentInnings={currentInningsNumber}
                legalBalls={legalBallsCount}
                balls={balls}
                nextOpenOver={nextOpenOver}
                isAuthenticated={isAuthenticated}
                userRole={currentUser?.role || 'FAN'}
                predictions={myPredictions}
                loading={predictionsLoading}
                error={predictionsError}
                onSubmitPrediction={handlePredictionSubmit}
              />

              <LeaderboardCard
                leaderboard={leaderboard}
                currentUserId={currentUser?.id || null}
                loading={leaderboardLoading}
                error={leaderboardError}
              />

              {match.innings && match.innings.length > 0 && (
                <div className="rounded-2xl border border-white/10 bg-navy-900 p-5">
                  <h2 className="font-display text-base font-bold text-white">
                    Innings Summary
                  </h2>
                  <div className="mt-3 space-y-2.5">
                    {match.innings.map((inn) => (
                      <div
                        key={inn.id}
                        className="flex items-center justify-between rounded-xl border border-white/10 bg-navy-950/60 px-3.5 py-2.5 text-xs"
                      >
                        <div>
                          <p className="font-semibold text-white">
                            Innings {inn.inningsNumber}: {inn.battingTeam}
                          </p>
                          <p className="text-slate-400">vs {inn.bowlingTeam}</p>
                        </div>
                        <span className="rounded bg-white/10 px-2 py-0.5 text-[10px] font-semibold text-amber-300 uppercase">
                          {inn.status}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
