export default function CompletenessPill({ c }: { c: { active: number; total: number } | null }) {
  if (!c) return <span className="text-neutral-600">—</span>;
  const ratio = c.active / c.total;
  const color =
    ratio >= 0.8 ? 'bg-emerald-900/60 text-emerald-300 border-emerald-700'
    : ratio >= 0.5 ? 'bg-sky-900/60 text-sky-300 border-sky-700'
    : 'bg-neutral-800 text-neutral-400 border-neutral-700';
  return (
    <span className={`inline-block rounded-full border px-1.5 text-[10px] leading-4 ${color}`}
      title={`${c.active} of ${c.total} sub-scores active`}>
      {c.active}/{c.total}
    </span>
  );
}
