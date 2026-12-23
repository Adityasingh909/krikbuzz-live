import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Cpu,
  Radio,
  Shield,
  Sparkles,
  Trophy,
} from 'lucide-react';
import LiveBadge from '../components/LiveBadge';
import { fetchMatches } from '../services/api';

const PLATFORM_PILLARS = [
  {
    icon: Radio,
    title: 'Real-Time WebSocket Engine',
    description:
      'Committed deliveries broadcast over a shared HTTP + ws server with automatic sequence replay.',
    badge: 'Live',
  },
  {
    icon: Cpu,
    title: 'PostgreSQL + Prisma Layer',
    description:
      'Transactional MatchState + Ball persistence with row-level locking and idempotent seeding.',
    badge: 'Active',
  },
  {
    icon: Sparkles,
    title: 'Gemini AI Match Analyst',
    description:
      'Live ball-by-ball AI commentary, fail-closed fan chat moderation, and DB-grounded match Q&A.',
    badge: 'Live',
  },
];

export default function HomePage() {
  const [matches, setMatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  useEffect(() => {
    let active = true;
    fetchMatches()
      .then((data) => {
        if (active) {
          setMatches(Array.isArray(data?.matches) ? data.matches : []);
          setLoadError('');
        }
      })
      .catch(() => {
        if (active) {
          setLoadError('Backend API offline — start the Express server to view live matches.');
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  const featuredMatch =
    matches.find((m) => m.id === 'demo') || matches[0] || null;
  const featuredInnings =
    featuredMatch?.innings?.find(
      (inn) => inn.inningsNumber === featuredMatch.currentInnings
    ) || featuredMatch?.innings?.[0];

  return (
    <div className="space-y-8">
      {/* Broadcast Hero */}
      <section className="relative overflow-hidden rounded-2xl border border-white/10 bg-gradient-to-br from-navy-900 via-navy-800 to-[#060d1f] p-6 shadow-2xl sm:p-8 lg:p-10">
        <div className="pointer-events-none absolute -top-24 -right-24 h-64 w-64 rounded-full bg-amber-400/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-24 h-64 w-64 rounded-full bg-emerald-500/10 blur-3xl" />

        <div className="relative grid gap-8 lg:grid-cols-12 lg:items-center">
          <div className="space-y-5 lg:col-span-7">
            <div className="flex flex-wrap items-center gap-3">
              <LiveBadge status="LIVE" label="Broadcast Studio" />
              <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-0.5 text-xs font-semibold text-amber-300">
                <Trophy className="h-3.5 w-3.5" />
                India AI Open Round 2
              </span>
            </div>

            <h1 className="font-display text-3xl font-bold tracking-tight text-white sm:text-4xl lg:text-5xl">
              Every Delivery.{' '}
              <span className="text-amber-400">Broadcast Speed.</span>
            </h1>

            <p className="max-w-2xl text-sm leading-relaxed text-slate-300 sm:text-base">
              Krikbuzz Live is a real-time cricket broadcast companion built on
              Node.js, Express 5, PostgreSQL, Prisma, and native WebSockets with
              sequence replay and reliable client recovery.
            </p>

            <div className="flex flex-wrap gap-3 pt-1">
              <Link
                to="/matches/demo"
                className="inline-flex items-center gap-2 rounded-xl bg-amber-400 px-5 py-2.5 text-sm font-bold text-navy-950 shadow-lg shadow-amber-500/20 transition hover:bg-amber-300"
              >
                Open Match Centre
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/signup"
                className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-white/5 px-5 py-2.5 text-sm font-semibold text-white transition hover:border-amber-400/50 hover:bg-white/10"
              >
                <Shield className="h-4 w-4 text-amber-400" />
                Create Account
              </Link>
            </div>
          </div>

          {/* Authoritative Featured Match Card */}
          <div className="rounded-2xl border border-amber-400/30 bg-navy-950/90 p-5 shadow-xl lg:col-span-5">
            {loading ? (
              <p className="py-8 text-center text-sm text-slate-400">
                Loading live scoreboard from PostgreSQL…
              </p>
            ) : loadError ? (
              <div className="space-y-2 py-6 text-center">
                <p className="text-sm font-semibold text-amber-300">
                  Live Feed Standby
                </p>
                <p className="text-xs text-slate-400">{loadError}</p>
              </div>
            ) : featuredMatch ? (
              <>
                <div className="flex items-center justify-between border-b border-white/10 pb-3">
                  <div className="min-w-0 pr-2">
                    <p className="text-[11px] font-semibold tracking-wider text-amber-300 uppercase">
                      Featured Match
                    </p>
                    <p className="truncate text-xs text-slate-300">
                      {featuredMatch.title}
                    </p>
                  </div>
                  <LiveBadge status={featuredMatch.status} />
                </div>

                <div className="mt-4 space-y-3">
                  <div className="flex items-center justify-between rounded-xl bg-navy-900/90 px-4 py-3 ring-1 ring-emerald-400/20">
                    <div>
                      <p className="font-display text-lg font-bold text-white">
                        {featuredInnings?.battingTeam || 'Batting'}
                      </p>
                      <p className="text-xs text-emerald-300">
                        Innings {featuredMatch.state?.innings || featuredMatch.currentInnings}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="font-display text-2xl font-bold text-white">
                        {featuredMatch.state?.totalRuns ?? 0}/
                        {featuredMatch.state?.wickets ?? 0}
                      </p>
                      <p className="text-xs text-slate-400">
                        ({featuredMatch.state?.overs || '0.0'} ov)
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between rounded-xl bg-navy-900/50 px-4 py-3 ring-1 ring-white/5">
                    <div>
                      <p className="font-display text-base font-semibold text-slate-200">
                        {featuredInnings?.bowlingTeam || 'Bowling'}
                      </p>
                      <p className="text-xs text-slate-400">Bowling</p>
                    </div>
                    <div className="text-right">
                      <p className="font-display text-base font-bold text-emerald-300">
                        RR {Number(featuredMatch.state?.runRate || 0).toFixed(2)}
                      </p>
                      <p className="text-xs text-slate-400">
                        {featuredMatch.state?.legalBalls ?? 0} legal balls
                      </p>
                    </div>
                  </div>
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3">
                  <span className="text-xs text-slate-400">
                    PostgreSQL Live State
                  </span>
                  <Link
                    to={`/matches/${featuredMatch.id}`}
                    className="text-xs font-semibold text-emerald-300 hover:text-emerald-200"
                  >
                    Open Live Stream →
                  </Link>
                </div>
              </>
            ) : (
              <p className="py-8 text-center text-sm text-slate-400">
                No matches seeded in PostgreSQL yet.
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Matches List from PostgreSQL */}
      {matches.length > 0 && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-xl font-bold text-white sm:text-2xl">
                Active Matches
              </h2>
              <p className="text-xs text-slate-400 sm:text-sm">
                Authoritative match state stored in PostgreSQL.
              </p>
            </div>
            <Link
              to="/matches/demo"
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-amber-300 hover:text-amber-200"
            >
              Match Centre
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {matches.map((match) => {
              const inn =
                match.innings?.find(
                  (i) => i.inningsNumber === match.currentInnings
                ) || match.innings?.[0];
              return (
                <Link
                  key={match.id}
                  to={`/matches/${match.id}`}
                  className="group flex flex-col justify-between rounded-2xl border border-white/10 bg-navy-900 p-5 transition hover:-translate-y-0.5 hover:border-amber-400/40 hover:bg-navy-800/80"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-md bg-white/5 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                        ID: {match.id}
                      </span>
                      <LiveBadge status={match.status} />
                    </div>

                    <p className="mt-2 truncate text-sm font-semibold text-white">
                      {match.title}
                    </p>

                    <div className="mt-4 flex items-baseline justify-between">
                      <span className="font-display text-base font-bold text-slate-200">
                        {inn?.battingTeam || 'Innings ' + match.currentInnings}
                      </span>
                      <span className="font-display text-xl font-bold text-white">
                        {match.state?.totalRuns ?? 0}/
                        {match.state?.wickets ?? 0}{' '}
                        <span className="text-xs font-normal text-slate-400">
                          ({match.state?.overs || '0.0'})
                        </span>
                      </span>
                    </div>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3 text-xs">
                    <span className="text-amber-300">
                      RR {Number(match.state?.runRate || 0).toFixed(2)}
                    </span>
                    <Activity className="h-4 w-4 shrink-0 text-slate-400 transition group-hover:text-amber-300" />
                  </div>
                </Link>
              );
            })}
          </div>
        </section>
      )}

      {/* Architecture Foundations */}
      <section className="grid gap-4 md:grid-cols-3">
        {PLATFORM_PILLARS.map((pillar) => {
          const Icon = pillar.icon;
          return (
            <div
              key={pillar.title}
              className="rounded-2xl border border-white/10 bg-navy-900/80 p-5"
            >
              <div className="flex items-center justify-between">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-400/15 text-amber-300">
                  <Icon className="h-5 w-5" />
                </span>
                <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[11px] font-medium text-slate-300">
                  {pillar.badge}
                </span>
              </div>
              <h3 className="mt-4 font-display text-base font-bold text-white">
                {pillar.title}
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-400 sm:text-sm">
                {pillar.description}
              </p>
            </div>
          );
        })}
      </section>
    </div>
  );
}
