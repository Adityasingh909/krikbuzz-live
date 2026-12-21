import { useNavigate, useParams } from 'react-router-dom';
import { MapPin, Sparkles, Timer, TrendingUp } from 'lucide-react';
import BallBadge from '../components/BallBadge';
import DemoBanner from '../components/DemoBanner';
import LiveBadge from '../components/LiveBadge';
import { DEMO_MATCHES, getDemoMatchById } from '../data/demoMatches';

export default function MatchCentrePage() {
  const { matchId } = useParams();
  const navigate = useNavigate();
  const activeMatch = getDemoMatchById(matchId);

  return (
    <div className="space-y-6">
      <DemoBanner context="Live scorecards, recent overs, and commentary" />

      {/* Match Switcher */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {DEMO_MATCHES.map((match) => {
          const isSelected = match.id === activeMatch.id;
          return (
            <button
              key={match.id}
              type="button"
              onClick={() => navigate(`/matches/${match.id}`)}
              className={[
                'flex shrink-0 items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition sm:text-sm',
                isSelected
                  ? 'border-amber-400/60 bg-amber-400/15 text-amber-200'
                  : 'border-white/10 bg-navy-900 text-slate-300 hover:border-white/25 hover:text-white',
              ].join(' ')}
            >
              <span>
                {match.teams.batting.code} vs {match.teams.bowling.code}
              </span>
              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-200">
                {match.format}
              </span>
            </button>
          );
        })}
      </div>

      {/* Main Broadcast Scoreboard */}
      <section className="rounded-2xl border border-amber-400/30 bg-gradient-to-br from-navy-900 to-navy-800 p-5 shadow-xl sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <LiveBadge status={activeMatch.status} />
              <span className="rounded-md border border-amber-400/30 bg-amber-400/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300 uppercase">
                Demo Scorecard
              </span>
            </div>
            <h1 className="mt-2 font-display text-2xl font-bold text-white sm:text-3xl">
              {activeMatch.teams.batting.name} vs{' '}
              {activeMatch.teams.bowling.name}
            </h1>
            <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-400 sm:text-sm">
              <MapPin className="h-3.5 w-3.5 text-amber-400" />
              {activeMatch.series} • {activeMatch.venue}
            </p>
          </div>

          <div className="flex gap-3">
            <div className="rounded-xl border border-white/10 bg-navy-950/70 px-3.5 py-2 text-center">
              <p className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                CRR
              </p>
              <p className="font-display text-lg font-bold text-emerald-300">
                {activeMatch.currentRunRate}
              </p>
            </div>
            {activeMatch.requiredRunRate && (
              <div className="rounded-xl border border-amber-400/30 bg-navy-950/70 px-3.5 py-2 text-center">
                <p className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
                  RRR
                </p>
                <p className="font-display text-lg font-bold text-amber-300">
                  {activeMatch.requiredRunRate}
                </p>
              </div>
            )}
          </div>
        </div>

        <div className="mt-5 grid gap-4 sm:grid-cols-2">
          <div className="flex items-center justify-between rounded-xl border border-emerald-400/30 bg-navy-950/80 px-4 py-3.5">
            <div>
              <p className="text-xs font-semibold tracking-wider text-emerald-300 uppercase">
                In Progress
              </p>
              <p className="font-display text-xl font-bold text-white">
                {activeMatch.teams.batting.name}
              </p>
            </div>
            <div className="text-right">
              <p className="font-display text-3xl font-bold text-white">
                {activeMatch.teams.batting.score}
              </p>
              <p className="text-xs text-slate-400">
                {activeMatch.teams.batting.overs} Overs
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-white/10 bg-navy-950/40 px-4 py-3.5">
            <div>
              <p className="text-xs font-semibold tracking-wider text-slate-400 uppercase">
                Opponent
              </p>
              <p className="font-display text-xl font-bold text-slate-200">
                {activeMatch.teams.bowling.name}
              </p>
            </div>
            <div className="text-right">
              <p className="font-display text-2xl font-bold text-slate-200">
                {activeMatch.teams.bowling.score}
              </p>
              <p className="text-xs text-slate-400">
                {activeMatch.teams.bowling.overs} Overs
              </p>
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-3 border-t border-white/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-2 text-sm font-semibold text-amber-300">
            <Timer className="h-4 w-4 shrink-0" />
            {activeMatch.statusText}
          </p>
          <div className="flex items-center gap-2 overflow-x-auto">
            <span className="text-xs font-medium text-slate-400 uppercase">
              Recent Balls:
            </span>
            {activeMatch.recentBalls.map((ball, index) => (
              <BallBadge key={`${ball}-${index}`} ball={ball} />
            ))}
          </div>
        </div>
      </section>

      {/* Responsive Scorecard + Commentary + AI Preview Grid */}
      <div className="grid gap-6 lg:grid-cols-12">
        <div className="space-y-6 lg:col-span-8">
          {/* Batting Table */}
          <div className="overflow-hidden rounded-2xl border border-white/10 bg-navy-900">
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
              <h2 className="font-display text-base font-bold text-white">
                Batters (Demo)
              </h2>
              <span className="text-xs text-slate-400">At the crease</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-white/10 bg-navy-950/60 text-xs text-slate-400 uppercase">
                  <tr>
                    <th className="px-5 py-3 font-semibold">Batter</th>
                    <th className="px-3 py-3 text-right font-semibold">R</th>
                    <th className="px-3 py-3 text-right font-semibold">B</th>
                    <th className="px-3 py-3 text-right font-semibold">4s</th>
                    <th className="px-3 py-3 text-right font-semibold">6s</th>
                    <th className="px-5 py-3 text-right font-semibold">SR</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {activeMatch.batters.map((batter) => (
                    <tr key={batter.name} className="hover:bg-white/[0.02]">
                      <td className="px-5 py-3 font-semibold text-white">
                        {batter.name}
                      </td>
                      <td className="px-3 py-3 text-right font-bold text-amber-300">
                        {batter.runs}
                      </td>
                      <td className="px-3 py-3 text-right text-slate-300">
                        {batter.balls}
                      </td>
                      <td className="px-3 py-3 text-right text-slate-300">
                        {batter.fours}
                      </td>
                      <td className="px-3 py-3 text-right text-slate-300">
                        {batter.sixes}
                      </td>
                      <td className="px-5 py-3 text-right text-emerald-300">
                        {batter.strikeRate}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Bowling Table */}
          <div className="overflow-hidden rounded-2xl border border-white/10 bg-navy-900">
            <div className="flex items-center justify-between border-b border-white/10 px-5 py-3.5">
              <h2 className="font-display text-base font-bold text-white">
                Bowlers (Demo)
              </h2>
              <span className="text-xs text-slate-400">Current spell</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-white/10 bg-navy-950/60 text-xs text-slate-400 uppercase">
                  <tr>
                    <th className="px-5 py-3 font-semibold">Bowler</th>
                    <th className="px-3 py-3 text-right font-semibold">O</th>
                    <th className="px-3 py-3 text-right font-semibold">M</th>
                    <th className="px-3 py-3 text-right font-semibold">R</th>
                    <th className="px-3 py-3 text-right font-semibold">W</th>
                    <th className="px-5 py-3 text-right font-semibold">ECO</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {activeMatch.bowlers.map((bowler) => (
                    <tr key={bowler.name} className="hover:bg-white/[0.02]">
                      <td className="px-5 py-3 font-semibold text-white">
                        {bowler.name}
                      </td>
                      <td className="px-3 py-3 text-right text-slate-300">
                        {bowler.overs}
                      </td>
                      <td className="px-3 py-3 text-right text-slate-300">
                        {bowler.maidens}
                      </td>
                      <td className="px-3 py-3 text-right text-slate-300">
                        {bowler.runs}
                      </td>
                      <td className="px-3 py-3 text-right font-bold text-amber-300">
                        {bowler.wickets}
                      </td>
                      <td className="px-5 py-3 text-right text-slate-200">
                        {bowler.economy}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Commentary Feed */}
          <div className="rounded-2xl border border-white/10 bg-navy-900 p-5">
            <h2 className="font-display text-base font-bold text-white">
              Ball-by-Ball Commentary (Demo)
            </h2>
            <div className="mt-4 space-y-3">
              {activeMatch.commentary.map((entry) => (
                <div
                  key={`${entry.over}-${entry.badge}`}
                  className="flex items-start gap-3 rounded-xl border border-white/5 bg-navy-950/60 p-3.5"
                >
                  <div className="flex flex-col items-center gap-1">
                    <span className="text-xs font-bold text-amber-300">
                      {entry.over}
                    </span>
                    <BallBadge ball={entry.badge} />
                  </div>
                  <p className="text-sm leading-relaxed text-slate-200">
                    {entry.text}
                  </p>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right Sidebar: Day 1 Placeholder Panels */}
        <aside className="space-y-6 lg:col-span-4">
          <div className="rounded-2xl border border-amber-400/25 bg-navy-900 p-5">
            <div className="flex items-center gap-2 text-amber-300">
              <Sparkles className="h-5 w-5" />
              <h2 className="font-display text-base font-bold text-white">
                AI Match Desk (Planned)
              </h2>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">
              Gemini-powered tactical match commentary, momentum shifts, and
              win-probability insights will connect here once the backend AI
              module in <code className="text-amber-300">server/src/ai</code> is
              implemented.
            </p>
            <div className="mt-4 rounded-xl border border-white/10 bg-navy-950/70 p-3.5 text-xs text-slate-400">
              Status: <span className="font-semibold text-amber-300">Day 1 Scaffolding</span>{' '}
              — No premature AI requests triggered.
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-navy-900 p-5">
            <div className="flex items-center gap-2 text-emerald-300">
              <TrendingUp className="h-5 w-5" />
              <h2 className="font-display text-base font-bold text-white">
                WebSocket Stream (Planned)
              </h2>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">
              Live ball events from{' '}
              <code className="text-emerald-300">server/src/simulator</code>{' '}
              will broadcast over <code className="text-emerald-300">ws</code>{' '}
              sharing the Node HTTP server on port 5000.
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
