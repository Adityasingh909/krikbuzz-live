import { Trophy } from 'lucide-react';

export default function LeaderboardCard({
  leaderboard = [],
  currentUserId = null,
  loading = false,
  error = '',
}) {
  return (
    <section
      data-testid="leaderboard-card"
      aria-labelledby="leaderboard-heading"
      className="rounded-2xl border border-white/10 bg-navy-900 p-5"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-amber-300">
          <Trophy className="h-5 w-5" aria-hidden="true" />
          <h2
            id="leaderboard-heading"
            className="font-display text-base font-bold text-white"
          >
            Prediction Leaderboard
          </h2>
        </div>
        <span className="text-[11px] text-slate-400">
          {leaderboard.length} fan{leaderboard.length === 1 ? '' : 's'}
        </span>
      </div>

      {loading ? (
        <p className="mt-3 text-xs text-slate-400">Loading leaderboard…</p>
      ) : error ? (
        <p role="alert" className="mt-3 text-xs text-rose-300">
          {error}
        </p>
      ) : leaderboard.length === 0 ? (
        <p
          data-testid="leaderboard-empty"
          className="mt-3 rounded-xl border border-dashed border-white/10 bg-navy-950/60 p-4 text-center text-xs text-slate-400"
        >
          No scored or active predictions on this match yet.
        </p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table
            data-testid="leaderboard-list"
            className="w-full text-left text-xs"
          >
            <thead>
              <tr className="border-b border-white/10 text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                <th scope="col" className="py-2 pr-2">
                  Rank
                </th>
                <th scope="col" className="py-2 pr-2">
                  Fan
                </th>
                <th scope="col" className="py-2 pr-2 text-right">
                  Exact / Preds
                </th>
                <th scope="col" className="py-2 text-right">
                  Points
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {leaderboard.map((entry) => {
                const isSelf =
                  currentUserId && entry.userId === currentUserId;
                return (
                  <tr
                    key={entry.userId}
                    data-testid={`leaderboard-row-${entry.rank}`}
                    className={
                      isSelf ? 'bg-amber-400/5' : 'hover:bg-white/[0.02]'
                    }
                  >
                    <td className="py-2.5 pr-2">
                      <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-amber-400/15 font-display text-[11px] font-bold text-amber-300">
                        #{entry.rank}
                      </span>
                    </td>
                    <td className="max-w-36 truncate py-2.5 pr-2 font-semibold text-white">
                      {entry.displayName}
                      {isSelf && (
                        <span className="ml-1.5 rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                          You
                        </span>
                      )}
                    </td>
                    <td className="py-2.5 pr-2 text-right text-slate-300">
                      {entry.correctPredictions} / {entry.totalPredictions}
                    </td>
                    <td className="py-2.5 text-right font-display text-sm font-bold text-emerald-300">
                      {entry.totalPoints} pts
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
