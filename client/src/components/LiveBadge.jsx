const STATUS_LABELS = {
  LIVE: 'Live',
  INNINGS_BREAK: 'Innings Break',
  COMPLETED: 'Completed',
  UPCOMING: 'Upcoming',
};

export default function LiveBadge({ status = 'LIVE', label }) {
  const isLive = status === 'LIVE';
  const displayLabel = label || STATUS_LABELS[status] || status;

  if (isLive) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold tracking-wider text-emerald-300 uppercase">
        <span className="relative flex h-2 w-2">
          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
          <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-400" />
        </span>
        {displayLabel}
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/35 bg-amber-400/10 px-2.5 py-0.5 text-xs font-semibold tracking-wider text-amber-300 uppercase">
      {displayLabel}
    </span>
  );
}
