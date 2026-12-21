function getBallBadgeClasses(ball) {
  if (ball === 'W') {
    return 'border-rose-400/50 bg-rose-500/20 text-rose-200';
  }
  if (ball === '6') {
    return 'border-amber-400/60 bg-amber-400/20 text-amber-300';
  }
  if (ball === '4') {
    return 'border-emerald-400/50 bg-emerald-500/20 text-emerald-300';
  }
  return 'border-white/15 bg-navy-800 text-slate-200';
}

export default function BallBadge({ ball }) {
  return (
    <span
      className={`inline-flex h-8 w-8 items-center justify-center rounded-full border text-xs font-bold ${getBallBadgeClasses(
        ball
      )}`}
    >
      {ball}
    </span>
  );
}
