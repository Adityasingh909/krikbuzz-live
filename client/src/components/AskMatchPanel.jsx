import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  Ban,
  Bot,
  CheckCircle2,
  Database,
  Loader2,
  Send,
  Sparkles,
} from 'lucide-react';

const MAX_QUESTION_LENGTH = 300;

const SUGGESTED_QUESTIONS = [
  'Who is the top scorer?',
  'How many runs have been scored?',
  'How many wickets have fallen?',
  'What happened in the previous over?',
];

function getStatusBadgeMeta(status) {
  if (status === 'ANSWERED') {
    return {
      label: 'Verified Match Data',
      icon: CheckCircle2,
      classes: 'border-emerald-400/35 bg-emerald-500/15 text-emerald-300',
    };
  }
  if (status === 'UNSUPPORTED') {
    return {
      label: 'Unsupported Question',
      icon: Ban,
      classes: 'border-amber-400/40 bg-amber-400/15 text-amber-200',
    };
  }
  return {
    label: status === 'EMPTY_MATCH' ? 'Empty Match' : 'Missing Data',
    icon: Database,
    classes: 'border-sky-400/35 bg-sky-500/15 text-sky-200',
  };
}

export default function AskMatchPanel({ isAuthenticated = false, onAskMatch }) {
  const [question, setQuestion] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [entries, setEntries] = useState([]);
  const submittingRef = useRef(false);

  async function submitQuestionText(rawText) {
    if (submittingRef.current || submitting) {
      return;
    }

    const trimmed = rawText.trim();
    if (!trimmed) {
      setError('Please enter a question about this match.');
      return;
    }
    if (trimmed.length > MAX_QUESTION_LENGTH) {
      setError(`Question cannot exceed ${MAX_QUESTION_LENGTH} characters.`);
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setError('');

    try {
      const result = await onAskMatch(trimmed);
      setEntries((prev) => [
        {
          id: `${Date.now()}-${prev.length}`,
          question: trimmed,
          answer: result?.answer || '',
          intent: result?.intent || '',
          status: result?.status || 'ANSWERED',
        },
        ...prev.slice(0, 7),
      ]);
      setQuestion('');
    } catch (err) {
      const status = err?.response?.status;
      if (status === 429) {
        setError(
          err?.response?.data?.error ||
            'Question rate limit reached (max 10 per minute). Please wait briefly.'
        );
      } else {
        setError(
          err?.response?.data?.error ||
            err?.message ||
            'Unable to answer right now.'
        );
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  function handleFormSubmit(event) {
    event.preventDefault();
    submitQuestionText(question);
  }

  return (
    <section
      data-testid="ask-match-panel"
      aria-labelledby="ask-match-heading"
      className="rounded-2xl border border-amber-400/25 bg-navy-900 p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-amber-300">
          <Sparkles className="h-5 w-5" aria-hidden="true" />
          <h2
            id="ask-match-heading"
            className="font-display text-base font-bold text-white"
          >
            Ask the Match Assistant
          </h2>
        </div>
        <span className="rounded-md border border-emerald-400/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 uppercase">
          DB-Grounded AI
        </span>
      </div>

      <p className="mt-1.5 text-xs text-slate-400">
        Ask statistical questions verified strictly against PostgreSQL ball records. Unsupported historical trivia is refused honestly.
      </p>

      {/* Suggested Example Questions */}
      <div className="mt-3 flex flex-wrap gap-1.5">
        {SUGGESTED_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            disabled={!isAuthenticated || submitting}
            onClick={() => {
              setQuestion(q);
              if (isAuthenticated && !submitting) {
                submitQuestionText(q);
              }
            }}
            data-testid="ask-suggestion-chip"
            className="rounded-full border border-white/15 bg-navy-950/70 px-3 py-1 text-[11px] font-medium text-slate-200 transition hover:border-amber-400/50 hover:text-amber-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      {!isAuthenticated ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-navy-950/60 px-3.5 py-3 text-xs">
          <span className="text-slate-300">
            Sign in to ask grounded questions about this live match.
          </span>
          <Link
            to="/login"
            className="rounded-lg bg-amber-400 px-3 py-1.5 font-bold text-navy-950 hover:bg-amber-300"
          >
            Sign In
          </Link>
        </div>
      ) : (
        <form onSubmit={handleFormSubmit} className="mt-3 space-y-2.5">
          <div>
            <label htmlFor="ask-match-input" className="sr-only">
              Ask a question about this match
            </label>
            <div className="flex gap-2">
              <input
                id="ask-match-input"
                data-testid="ask-match-input"
                type="text"
                maxLength={MAX_QUESTION_LENGTH + 20}
                value={question}
                onChange={(e) => {
                  setQuestion(e.target.value);
                  if (error) {
                    setError('');
                  }
                }}
                placeholder="Ask about runs, wickets, overs, top scorer…"
                disabled={submitting}
                className="min-w-0 flex-1 rounded-xl border border-white/15 bg-navy-950 px-3.5 py-2 text-xs text-white placeholder-slate-500 transition focus:border-amber-400 focus:outline-none disabled:opacity-60"
              />
              <button
                type="submit"
                data-testid="ask-match-submit-btn"
                disabled={submitting}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-xs font-bold text-navy-950 transition hover:bg-amber-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300 disabled:opacity-60"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Checking…
                  </>
                ) : (
                  <>
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    Ask
                  </>
                )}
              </button>
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] text-slate-400">
              <span>Press Enter to submit • Max {MAX_QUESTION_LENGTH} chars</span>
              <span>
                {question.length}/{MAX_QUESTION_LENGTH}
              </span>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              data-testid="ask-match-error"
              className="flex items-start gap-2 rounded-xl border border-rose-400/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-100"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
              <span>{error}</span>
            </div>
          )}
        </form>
      )}

      {/* Grounded Answers List */}
      {entries.length > 0 && (
        <div
          data-testid="ask-match-responses"
          className="mt-4 space-y-2.5 border-t border-white/10 pt-3"
        >
          {entries.map((item) => {
            const meta = getStatusBadgeMeta(item.status);
            const StatusIcon = meta.icon;
            return (
              <div
                key={item.id}
                data-testid="ask-response-card"
                data-answer-status={item.status}
                className="rounded-xl border border-white/10 bg-navy-950/75 p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold text-slate-300">
                    Q: {item.question}
                  </p>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${meta.classes}`}
                  >
                    <StatusIcon className="h-3 w-3" aria-hidden="true" />
                    {meta.label}
                  </span>
                </div>
                <p
                  data-testid="ask-answer-text"
                  className="mt-2 flex items-start gap-2 leading-relaxed text-white"
                >
                  <Bot
                    className="mt-0.5 h-4 w-4 shrink-0 text-amber-300"
                    aria-hidden="true"
                  />
                  <span>{item.answer}</span>
                </p>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
