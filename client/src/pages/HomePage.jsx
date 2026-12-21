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
import BallBadge from '../components/BallBadge';
import DemoBanner from '../components/DemoBanner';
import LiveBadge from '../components/LiveBadge';
import { DEMO_MATCHES } from '../data/demoMatches';

const ROADMAP_PILLARS = [
  {
    icon: Radio,
    title: 'Real-Time WebSocket Engine',
    description:
      'Shared HTTP + ws server architecture ready for low-latency ball-by-ball updates.',
    badge: 'Backend Ready',
  },
  {
    icon: Cpu,
    title: 'PostgreSQL + Prisma Layer',
    description:
      'Relational match, scorecard, and user foundations backed by Prisma ORM.',
    badge: 'Initialized',
  },
  {
    icon: Sparkles,
    title: 'Gemini AI Match Analyst',
    description:
      'Modular server/src/ai workspace reserved for tactical insights and momentum reads.',
    badge: 'Upcoming',
  },
];

export default function HomePage() {
  const featuredMatch = DEMO_MATCHES[0];

  return (
    <div className="space-y-8">
      <DemoBanner context="Featured scores, ticker cards, and recent ball feeds" />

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
              Krikbuzz Live is a real-time cricket broadcast companion built on a
              full-stack Node.js, Express 5, PostgreSQL, Prisma, and WebSocket
              foundation—designed for crisp live scoreboards and upcoming AI
              match intelligence.
            </p>

            <div className="flex flex-wrap gap-3 pt-1">
              <Link
                to="/matches"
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

          {/* Featured Demo Scoreboard Card */}
          <div className="rounded-2xl border border-amber-400/30 bg-navy-950/90 p-5 shadow-xl lg:col-span-5">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <p className="text-[11px] font-semibold tracking-wider text-amber-300 uppercase">
                  Demo Featured Match
                </p>
                <p className="text-xs text-slate-400">{featuredMatch.series}</p>
              </div>
              <LiveBadge status={featuredMatch.status} />
            </div>

            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between rounded-xl bg-navy-900/90 px-4 py-3 ring-1 ring-emerald-400/20">
                <div>
                  <p className="font-display text-lg font-bold text-white">
                    {featuredMatch.teams.batting.name}
                  </p>
                  <p className="text-xs text-emerald-300">Batting</p>
                </div>
                <div className="text-right">
                  <p className="font-display text-2xl font-bold text-white">
                    {featuredMatch.teams.batting.score}
                  </p>
                  <p className="text-xs text-slate-400">
                    ({featuredMatch.teams.batting.overs} ov)
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-xl bg-navy-900/50 px-4 py-3 ring-1 ring-white/5">
                <div>
                  <p className="font-display text-base font-semibold text-slate-200">
                    {featuredMatch.teams.bowling.name}
                  </p>
                  <p className="text-xs text-slate-400">1st Innings</p>
                </div>
                <div className="text-right">
                  <p className="font-display text-lg font-bold text-slate-200">
                    {featuredMatch.teams.bowling.score}
                  </p>
                  <p className="text-xs text-slate-400">
                    ({featuredMatch.teams.bowling.overs} ov)
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
              <p className="text-xs font-medium text-amber-300">
                {featuredMatch.statusText}
              </p>
              <Link
                to={`/matches/${featuredMatch.id}`}
                className="text-xs font-semibold text-emerald-300 hover:text-emerald-200"
              >
                View Scorecard →
              </Link>
            </div>

            <div className="mt-3 flex items-center gap-2 overflow-x-auto pt-1">
              <span className="text-[11px] font-medium text-slate-400 uppercase">
                Last 6:
              </span>
              {featuredMatch.recentBalls.map((ball, index) => (
                <BallBadge key={`${ball}-${index}`} ball={ball} />
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Match Strip (Temporary Demo Data) */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-xl font-bold text-white sm:text-2xl">
              Match Broadcast Strip
            </h2>
            <p className="text-xs text-slate-400 sm:text-sm">
              Sample multi-format cards using temporary Day 1 demo data.
            </p>
          </div>
          <Link
            to="/matches"
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-amber-300 hover:text-amber-200"
          >
            All Matches
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {DEMO_MATCHES.map((match) => (
            <Link
              key={match.id}
              to={`/matches/${match.id}`}
              className="group flex flex-col justify-between rounded-2xl border border-white/10 bg-navy-900 p-5 transition hover:-translate-y-0.5 hover:border-amber-400/40 hover:bg-navy-800/80"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="rounded-md bg-white/5 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                    {match.format} • DEMO
                  </span>
                  <LiveBadge status={match.status} />
                </div>

                <p className="mt-2 truncate text-xs text-slate-400">
                  {match.series}
                </p>

                <div className="mt-4 space-y-2">
                  <div className="flex items-baseline justify-between">
                    <span className="font-display text-base font-bold text-white">
                      {match.teams.batting.code}
                    </span>
                    <span className="font-display text-lg font-bold text-white">
                      {match.teams.batting.score}{' '}
                      <span className="text-xs font-normal text-slate-400">
                        ({match.teams.batting.overs})
                      </span>
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between">
                    <span className="font-display text-base font-semibold text-slate-300">
                      {match.teams.bowling.code}
                    </span>
                    <span className="text-sm font-semibold text-slate-300">
                      {match.teams.bowling.score}{' '}
                      <span className="text-xs font-normal text-slate-500">
                        ({match.teams.bowling.overs})
                      </span>
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-white/10 pt-3 text-xs">
                <span className="truncate text-amber-300">
                  {match.statusText}
                </span>
                <Activity className="ml-2 h-4 w-4 shrink-0 text-slate-400 transition group-hover:text-amber-300" />
              </div>
            </Link>
          ))}
        </div>
      </section>

      {/* Architecture Foundations */}
      <section className="grid gap-4 md:grid-cols-3">
        {ROADMAP_PILLARS.map((pillar) => {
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
