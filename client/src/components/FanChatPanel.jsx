import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDown,
  Loader2,
  MessageSquare,
  Send,
  ShieldAlert,
  Wifi,
  WifiOff,
} from 'lucide-react';

const MAX_CHAT_LENGTH = 500;

function formatChatTime(isoString) {
  if (!isoString) {
    return '';
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function classifyChatError(err) {
  const status = err?.response?.status;
  const data = err?.response?.data;

  if (status === 429) {
    const retryAfter = err?.response?.headers?.['retry-after'];
    const waitNote = retryAfter ? ` Try again in ~${retryAfter}s.` : '';
    return {
      kind: 'rate-limit',
      message: `${
        data?.error || 'Rate limit exceeded (max 5 messages per 10s).'
      }${waitNote}`,
    };
  }

  if (status === 422) {
    const moderationDetail = Array.isArray(data?.details)
      ? data.details.find((d) => d.field === 'moderation')
      : null;
    const reasonSuffix = moderationDetail?.reason
      ? ` (${moderationDetail.reason})`
      : '';
    return {
      kind: 'moderation',
      message: `Message blocked by AI safety moderation and was not posted${reasonSuffix}.`,
    };
  }

  if (status === 503) {
    return {
      kind: 'unavailable',
      message:
        data?.error ||
        'Chat safety moderation service is temporarily unavailable; message was not posted.',
    };
  }

  return {
    kind: 'error',
    message: data?.error || err?.message || 'Unable to send chat message.',
  };
}

export default function FanChatPanel({
  messages = [],
  loading = false,
  loadingMore = false,
  hasMore = false,
  loadError = '',
  wsStatus = 'idle',
  isAuthenticated = false,
  currentUserId = null,
  onSendMessage,
  onLoadMore,
  onRetryHistory,
}) {
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [submitError, setSubmitError] = useState(null);
  const [stickToBottom, setStickToBottom] = useState(true);
  const listRef = useRef(null);
  const prevLenRef = useRef(messages.length);
  const sendingRef = useRef(false);

  useEffect(() => {
    const el = listRef.current;
    if (!el) {
      return;
    }
    const grew = messages.length > prevLenRef.current;
    prevLenRef.current = messages.length;
    if (grew && stickToBottom) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages.length, stickToBottom]);

  function handleScroll() {
    const el = listRef.current;
    if (!el) {
      return;
    }
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 72;
    setStickToBottom(nearBottom);
  }

  function jumpToLatest() {
    const el = listRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
      setStickToBottom(true);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (sendingRef.current || sending) {
      return;
    }

    const trimmed = draft.trim();
    if (!trimmed) {
      setSubmitError({
        kind: 'error',
        message: 'Please enter a message before sending.',
      });
      return;
    }
    if (trimmed.length > MAX_CHAT_LENGTH) {
      setSubmitError({
        kind: 'error',
        message: `Chat message cannot exceed ${MAX_CHAT_LENGTH} characters.`,
      });
      return;
    }

    sendingRef.current = true;
    setSending(true);
    setSubmitError(null);
    setStickToBottom(true);

    try {
      await onSendMessage(trimmed);
      setDraft('');
      setTimeout(jumpToLatest, 30);
    } catch (err) {
      setSubmitError(classifyChatError(err));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  const remaining = MAX_CHAT_LENGTH - draft.length;

  return (
    <section
      data-testid="fan-chat-panel"
      aria-labelledby="fan-chat-heading"
      className="flex flex-col rounded-2xl border border-white/10 bg-navy-900 p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
        <div className="flex items-center gap-2 text-sky-300">
          <MessageSquare className="h-5 w-5" aria-hidden="true" />
          <h2
            id="fan-chat-heading"
            className="font-display text-base font-bold text-white"
          >
            Live Fan Chat
          </h2>
        </div>

        <span
          data-testid="chat-connection-status"
          className={[
            'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
            wsStatus === 'connected'
              ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300'
              : wsStatus === 'reconnecting' || wsStatus === 'connecting'
                ? 'border-amber-400/35 bg-amber-400/15 text-amber-300'
                : 'border-white/15 bg-white/5 text-slate-300',
          ].join(' ')}
        >
          {wsStatus === 'connected' ? (
            <Wifi className="h-3 w-3" aria-hidden="true" />
          ) : (
            <WifiOff className="h-3 w-3" aria-hidden="true" />
          )}
          {wsStatus === 'connected'
            ? 'Live'
            : wsStatus === 'reconnecting'
              ? 'Reconnecting…'
              : isAuthenticated
                ? 'Syncing…'
                : 'History Only'}
        </span>
      </div>

      {/* Chat Stream */}
      <div className="relative mt-3">
        <div
          ref={listRef}
          onScroll={handleScroll}
          role="log"
          aria-live="polite"
          aria-label="Live fan chat messages"
          data-testid="chat-message-list"
          className="h-64 space-y-2.5 overflow-y-auto rounded-xl border border-white/10 bg-navy-950/75 p-3"
        >
          {hasMore && (
            <div className="text-center">
              <button
                type="button"
                onClick={onLoadMore}
                disabled={loadingMore}
                className="rounded-lg border border-white/10 bg-navy-900 px-3 py-1 text-[11px] font-semibold text-slate-300 transition hover:border-amber-400/40 hover:text-white disabled:opacity-50"
              >
                {loadingMore ? 'Loading older…' : 'Load earlier messages'}
              </button>
            </div>
          )}

          {loading ? (
            <div className="flex h-full items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
              Loading chat history…
            </div>
          ) : loadError ? (
            <div
              role="alert"
              className="flex h-full flex-col items-center justify-center gap-2 text-center text-xs text-rose-300"
            >
              <p>{loadError}</p>
              <button
                type="button"
                onClick={onRetryHistory}
                className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-3 py-1 font-semibold text-rose-100 hover:bg-rose-500/25"
              >
                Retry
              </button>
            </div>
          ) : messages.length === 0 ? (
            <div
              data-testid="chat-empty-state"
              className="flex h-full items-center justify-center text-center text-xs text-slate-400"
            >
              No messages yet. Start the match conversation!
            </div>
          ) : (
            messages.map((msg) => {
              const isOwn = currentUserId && msg.userId === currentUserId;
              return (
                <article
                  key={msg.id}
                  data-testid={`chat-message-${msg.id}`}
                  className={[
                    'rounded-xl border px-3 py-2 text-xs',
                    isOwn
                      ? 'border-amber-400/30 bg-amber-400/10'
                      : 'border-white/5 bg-navy-900/90',
                  ].join(' ')}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-semibold text-amber-300">
                      {msg.name || 'Fan'}
                      {isOwn && (
                        <span className="ml-1.5 rounded bg-amber-400/20 px-1 py-0.5 text-[10px] text-amber-200">
                          You
                        </span>
                      )}
                    </span>
                    <time
                      dateTime={msg.createdAt}
                      title={msg.createdAt}
                      className="shrink-0 text-[10px] text-slate-400"
                    >
                      {formatChatTime(msg.createdAt)}
                    </time>
                  </div>
                  <p className="mt-1 break-words leading-relaxed text-slate-100">
                    {msg.text}
                  </p>
                </article>
              );
            })
          )}
        </div>

        {!stickToBottom && messages.length > 0 && (
          <button
            type="button"
            onClick={jumpToLatest}
            className="absolute right-3 bottom-3 inline-flex items-center gap-1 rounded-full border border-amber-400/50 bg-navy-900/95 px-2.5 py-1 text-[11px] font-semibold text-amber-300 shadow-lg hover:bg-navy-800"
          >
            <ArrowDown className="h-3 w-3" aria-hidden="true" />
            Latest
          </button>
        )}
      </div>

      {/* Chat Composer or Sign In Callout */}
      {!isAuthenticated ? (
        <div className="mt-3 flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-navy-950/60 px-3 py-2.5 text-xs">
          <span className="text-slate-300">
            Sign in to join moderated fan chat.
          </span>
          <Link
            to="/login"
            className="shrink-0 rounded-lg bg-amber-400 px-3 py-1.5 font-bold text-navy-950 hover:bg-amber-300"
          >
            Sign In
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-3 space-y-2">
          <div>
            <label htmlFor="fan-chat-input" className="sr-only">
              Write a fan chat message
            </label>
            <div className="flex gap-2">
              <input
                id="fan-chat-input"
                data-testid="chat-input"
                type="text"
                maxLength={MAX_CHAT_LENGTH + 20}
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value);
                  if (submitError) {
                    setSubmitError(null);
                  }
                }}
                placeholder="React live (AI safety moderated)…"
                disabled={sending}
                className="min-w-0 flex-1 rounded-xl border border-white/15 bg-navy-950 px-3 py-2 text-xs text-white placeholder-slate-500 transition focus:border-amber-400 focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                data-testid="chat-send-btn"
                disabled={sending}
                aria-label="Send chat message"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-bold text-navy-950 transition hover:bg-amber-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 disabled:opacity-60"
              >
                {sending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                Send
              </button>
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
              <span>Press Enter to send • 5 msgs / 10s limit</span>
              <span className={remaining < 0 ? 'font-bold text-rose-300' : ''}>
                {draft.length}/{MAX_CHAT_LENGTH}
              </span>
            </div>
          </div>

          {submitError && (
            <div
              role="alert"
              data-testid="chat-submit-error"
              data-error-kind={submitError.kind}
              className={[
                'flex items-start gap-2 rounded-xl border px-3 py-2 text-xs',
                submitError.kind === 'moderation'
                  ? 'border-amber-400/45 bg-amber-400/15 text-amber-100'
                  : 'border-rose-400/40 bg-rose-500/15 text-rose-100',
              ].join(' ')}
            >
              {submitError.kind === 'moderation' ? (
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              ) : (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
              )}
              <span>{submitError.message}</span>
            </div>
          )}
        </form>
      )}
    </section>
  );
}
