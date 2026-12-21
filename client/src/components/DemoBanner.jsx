import { AlertTriangle } from 'lucide-react';

export default function DemoBanner({ context = 'Match scores and commentary' }) {
  return (
    <div
      role="status"
      className="flex flex-col gap-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-4 py-3 text-xs text-amber-100 sm:flex-row sm:items-center sm:justify-between sm:text-sm"
    >
      <div className="flex items-start gap-2.5 sm:items-center">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400 sm:mt-0" />
        <p>
          <span className="font-semibold text-amber-300">
            TEMPORARY DEMO DATA:
          </span>{' '}
          {context} shown here use static Day 1 preview data until live
          PostgreSQL and WebSocket streams are connected.
        </p>
      </div>
      <span className="w-fit shrink-0 rounded-full border border-amber-400/40 bg-navy-950/60 px-2.5 py-0.5 text-[11px] font-semibold tracking-wider text-amber-300 uppercase">
        Day 1 Preview
      </span>
    </div>
  );
}
