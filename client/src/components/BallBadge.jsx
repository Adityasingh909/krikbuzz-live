function getBallBadgeClasses(ball) {
  const label = String(ball);
  if (label === 'W') {
    return 'border-rose-400/50 bg-rose-500/20 text-rose-200';
  }
  if (label === '6') {
    return 'border-amber-400/60 bg-amber-400/20 text-amber-300';
  }
  if (label === '4') {
    return 'border-emerald-400/50 bg-emerald-500/20 text-emerald-300';
  }
  if (
    label.includes('Wd') ||
    label.includes('Nb') ||
    label.endsWith('B') ||
    label.endsWith('Lb')
  ) {
    return 'border-sky-400/45 bg-sky-500/15 text-sky-200';
  }
  return 'border-white/15 bg-navy-800 text-slate-200';
}

export default function BallBadge({ ball }) {
  return (
    <span
      className={`inline-flex h-8 min-w-8 items-center justify-center rounded-full border px-1.5 text-xs font-bold ${getBallBadgeClasses(
        ball
      )}`}
    >
      {ball}
    </span>
  );
}
