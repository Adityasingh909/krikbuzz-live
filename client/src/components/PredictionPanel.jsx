import { useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CheckCircle2,
  Clock,
  Lock,
  Send,
  ShieldAlert,
  Target,
  Unlock,
} from 'lucide-react';
import { computeOverTargetState } from '../utils/scoreboardState';

const BUCKET_OPTIONS = [
  { value: '0-5', label: '0–5 runs' },
  { value: '6-10', label: '6–10 runs' },
  { value: '11+', label: '11+ runs' },
];

function formatPredictionResult(pred) {
  if (!pred.scoredAt) {
    return {
      label: 'Awaiting Over Result',
      detail: 'Scored automatically once 6 legal deliveries complete.',
      toneClass: 'text-slate-400',
    };
  }

  const actualSuffix =
    typeof pred.actualRuns === 'number' && pred.actualBucket
      ? `Actual ${pred.actualRuns} runs (${pred.actualBucket})`
      : 'Over completed';

  if (pred.points === 10) {
    return {
      label: 'Exact Match',
      detail: actualSuffix,
      toneClass: 'text-emerald-300',
    };
  }
  if (pred.points === 3) {
    return {
      label: 'Adjacent Bucket',
      detail: actualSuffix,
      toneClass: 'text-amber-300',
    };
  }
  return {
    label: 'Missed',
    detail: actualSuffix,
    toneClass: 'text-slate-300',
  };
}

export default function PredictionPanel({
  matchStatus,
  currentInnings,
  legalBalls = 0,
  balls = [],
  nextOpenOver,
  isAuthenticated,
  userRole = 'FAN',
  predictions = [],
  loading,
  error,
  onSubmitPrediction,
}) {
  const [customOver, setCustomOver] = useState(null);
  const [selectedBucket, setSelectedBucket] = useState('6-10');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState({ type: '', message: '' });
  const submittingRef = useRef(false);

  const isCompleted = matchStatus === 'COMPLETED';
  const isBreak = matchStatus === 'INNINGS_BREAK';
  const targetInnings = isBreak
    ? Math.min(2, currentInnings + 1)
    : currentInnings;
  const fallbackOver = isBreak ? 1 : nextOpenOver;
  const effectiveOver =
    customOver !== null && customOver >= 1 && customOver <= 20
      ? customOver
      : fallbackOver;
  const targetOver = isBreak ? 1 : effectiveOver;

  const targetState = computeOverTargetState({
    matchStatus,
    currentInnings,
    legalBalls,
    balls,
    predictions,
    targetInnings,
    targetOver,
    userRole,
  });

  const quickOvers = [fallbackOver, fallbackOver + 1, fallbackOver + 2].filter(
    (overNum, idx, arr) =>
      overNum >= 1 && overNum <= 20 && arr.indexOf(overNum) === idx
  );

  async function handleSubmit(event) {
    event.preventDefault();
    if (targetState.isLocked || submittingRef.current || submitting) {
      return;
    }

    submittingRef.current = true;
    setFeedback({ type: '', message: '' });
    setSubmitting(true);

    try {
      const data = await onSubmitPrediction({
        innings: targetInnings,
        over: targetOver,
        bucket: selectedBucket,
      });
      const created = data?.prediction;
      setFeedback({
        type: 'success',
        message: `Submitted Over ${created.over} (Inn ${created.innings}): ${created.bucket} locked cleanly.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message:
          err?.response?.data?.error ||
          err?.message ||
          'Unable to submit prediction.',
      });
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  return (
    <section
      data-testid="prediction-panel"
      aria-labelledby="prediction-panel-heading"
      className="rounded-2xl border border-emerald-400/25 bg-navy-900 p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-emerald-300">
          <Target className="h-5 w-5" aria-hidden="true" />
          <h2
            id="prediction-panel-heading"
            className="font-display text-base font-bold text-white"
          >
            Over Predictions
          </h2>
        </div>
        <div className="flex items-center gap-1.5">
          <span
            data-testid="prediction-current-innings"
            className="rounded-md border border-white/15 bg-white/5 px-2 py-0.5 text-[11px] font-semibold text-amber-300"
          >
            Current: Innings {currentInnings}
          </span>
          <span className="rounded-md bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-slate-300 uppercase">
            10 exact • 3 adj
          </span>
        </div>
      </div>

      <p className="mt-1.5 text-xs text-slate-400">
        Predict total runs (including extras) before the first delivery of the target over commits.
      </p>

      {/* Authoritative Lock Status Pill */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-navy-950/70 px-3 py-2">
        <span className="text-xs font-medium text-slate-300">
          Target Window (Inn {targetInnings}, Ov {targetOver})
        </span>
        <span
          data-testid="prediction-lock-status"
          className={[
            'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
            targetState.isLocked
              ? targetState.lockState === 'ALREADY_PREDICTED'
                ? 'border-amber-400/40 bg-amber-400/15 text-amber-300'
                : 'border-rose-400/35 bg-rose-500/15 text-rose-200'
              : 'border-emerald-400/40 bg-emerald-500/15 text-emerald-300',
          ].join(' ')}
        >
          {targetState.isLocked ? (
            <Lock className="h-3 w-3" aria-hidden="true" />
          ) : (
            <Unlock className="h-3 w-3" aria-hidden="true" />
          )}
          {targetState.lockLabel}
        </span>
      </div>

      {!isAuthenticated ? (
        <div className="mt-4 rounded-xl border border-white/10 bg-navy-950/70 p-4 text-center">
          <p className="text-xs text-slate-300">
            Sign in with a fan account to submit over predictions and earn leaderboard points.
          </p>
          <Link
            to="/login"
            className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-bold text-navy-950 transition hover:bg-amber-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-300"
          >
            Sign In to Predict
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {userRole === 'ADMIN' && (
            <div
              role="note"
              className="flex items-start gap-2 rounded-xl border border-amber-400/35 bg-amber-400/10 p-2.5 text-xs text-amber-200"
            >
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <span>
                Signed in as ADMIN. Only FAN accounts can submit predictions.
              </span>
            </div>
          )}

          {/* Target Over Selector */}
          <div className="space-y-2 rounded-xl border border-white/10 bg-navy-950/60 p-3">
            <div className="flex items-center justify-between gap-3">
              <label
                htmlFor="prediction-over-input"
                className="text-xs font-semibold text-slate-200"
              >
                Target Over • Innings {targetInnings}
              </label>
              <input
                id="prediction-over-input"
                data-testid="prediction-over-input"
                type="number"
                min={1}
                max={20}
                value={targetOver}
                disabled={isBreak || isCompleted}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  if (Number.isInteger(val) && val >= 1 && val <= 20) {
                    setCustomOver(val);
                    setFeedback({ type: '', message: '' });
                  }
                }}
                className="w-16 rounded-lg border border-white/15 bg-navy-900 px-2 py-1 text-center text-xs font-bold text-amber-300 focus:border-amber-400 focus:outline-none disabled:opacity-50"
              />
            </div>

            {!isCompleted && !isBreak && quickOvers.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-slate-400">Quick select:</span>
                {quickOvers.map((overNum) => {
                  const isSelected = overNum === targetOver;
                  const predictedForOver = predictions.some(
                    (p) => p.innings === targetInnings && p.over === overNum
                  );
                  return (
                    <button
                      key={overNum}
                      type="button"
                      onClick={() => {
                        setCustomOver(overNum);
                        setFeedback({ type: '', message: '' });
                      }}
                      className={[
                        'rounded-lg border px-2 py-1 text-[11px] font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400',
                        isSelected
                          ? 'border-amber-400 bg-amber-400/20 text-amber-200'
                          : 'border-white/10 bg-navy-900 text-slate-300 hover:border-white/25 hover:text-white',
                      ].join(' ')}
                    >
                      Over {overNum}
                      {predictedForOver ? ' ✓' : ''}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Selected Over Already Predicted Card */}
          {targetState.existingPrediction && (
            <div
              data-testid="selected-over-prediction"
              className="rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-2.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-amber-200">
                  Submitted Prediction (Inn {targetInnings}, Ov {targetOver}):{' '}
                  <strong className="text-white">
                    {targetState.existingPrediction.bucket}
                  </strong>
                </span>
                <span className="font-bold text-emerald-300">
                  {targetState.existingPrediction.scoredAt
                    ? `+${targetState.existingPrediction.points} pts`
                    : 'Pending'}
                </span>
              </div>
            </div>
          )}

          {/* Three Prediction Buckets */}
          <fieldset disabled={targetState.isLocked || submitting} className="space-y-1.5">
            <legend className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              Run Bucket
            </legend>
            <div className="grid grid-cols-3 gap-2">
              {BUCKET_OPTIONS.map((opt) => {
                const active = selectedBucket === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    data-testid={`bucket-btn-${opt.value}`}
                    aria-pressed={active}
                    disabled={targetState.isLocked || submitting}
                    onClick={() => setSelectedBucket(opt.value)}
                    className={[
                      'rounded-xl border px-2 py-2.5 text-center text-xs font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 disabled:cursor-not-allowed disabled:opacity-45',
                      active
                        ? 'border-amber-400 bg-amber-400/20 text-amber-200'
                        : 'border-white/10 bg-navy-950/70 text-slate-300 hover:border-white/25 hover:text-white',
                    ].join(' ')}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </fieldset>

          <button
            type="submit"
            data-testid="submit-prediction-btn"
            disabled={targetState.isLocked || submitting}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-2.5 text-xs font-bold text-navy-950 transition hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300 disabled:cursor-not-allowed disabled:bg-slate-700 disabled:text-slate-300"
          >
            {targetState.isLocked ? (
              <>
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                {targetState.lockState === 'ALREADY_PREDICTED'
                  ? `Already Submitted for Over ${targetOver}`
                  : `Over ${targetOver} Controls Locked`}
              </>
            ) : (
              <>
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                {submitting
                  ? 'Locking Prediction…'
                  : `Submit Over ${targetOver} (${selectedBucket})`}
              </>
            )}
          </button>

          {feedback.message && (
            <p
              data-testid="prediction-feedback"
              role={feedback.type === 'error' ? 'alert' : 'status'}
              className={[
                'rounded-xl border px-3 py-2 text-xs',
                feedback.type === 'success'
                  ? 'border-emerald-400/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-rose-400/35 bg-rose-500/10 text-rose-200',
              ].join(' ')}
            >
              {feedback.message}
            </p>
          )}
        </form>
      )}

      {/* User's Submitted Predictions, Results & Awarded Points */}
      {isAuthenticated && (
        <div className="mt-4 border-t border-white/10 pt-3">
          <p className="text-xs font-semibold tracking-wider text-slate-400 uppercase">
            Your Predictions &amp; Results
          </p>

          {loading ? (
            <p className="mt-2 text-xs text-slate-400">Loading predictions…</p>
          ) : error ? (
            <p role="alert" className="mt-2 text-xs text-rose-300">
              {error}
            </p>
          ) : predictions.length === 0 ? (
            <p
              data-testid="my-predictions-empty"
              className="mt-2 rounded-xl border border-dashed border-white/10 bg-navy-950/50 p-3 text-center text-xs text-slate-400"
            >
              No predictions submitted for this match yet.
            </p>
          ) : (
            <div
              data-testid="my-predictions-list"
              className="mt-2 max-h-56 space-y-2 overflow-y-auto pr-0.5"
            >
              {predictions.map((pred) => {
                const outcome = formatPredictionResult(pred);
                return (
                  <div
                    key={pred.id}
                    data-testid={`prediction-row-${pred.innings}-${pred.over}`}
                    className="rounded-xl border border-white/10 bg-navy-950/60 px-3 py-2.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-white">
                        Innings {pred.innings} • Over {pred.over}
                      </p>
                      {pred.scoredAt ? (
                        <span
                          data-testid={`prediction-points-${pred.innings}-${pred.over}`}
                          className={[
                            'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold',
                            pred.points === 10
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : pred.points === 3
                                ? 'bg-amber-400/20 text-amber-300'
                                : 'bg-white/10 text-slate-300',
                          ].join(' ')}
                        >
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          {pred.points > 0 ? `+${pred.points} pts` : '0 pts'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full bg-white/5 px-2 py-0.5 text-[11px] font-medium text-slate-300">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          Pending
                        </span>
                      )}
                    </div>

                    <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px]">
                      <span className="text-slate-300">
                        Pick:{' '}
                        <strong className="text-amber-300">{pred.bucket}</strong>
                      </span>
                      <span className={`font-semibold ${outcome.toneClass}`}>
                        {outcome.label} • {outcome.detail}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
