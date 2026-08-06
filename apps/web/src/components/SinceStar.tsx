/** Price multiple since starring — the "called it" metric. */
export function sinceStarPill(baseline: number | null, current: number | null):
  { label: string; tone: 'none' | 'up' | 'flat' | 'down' } {
  if (baseline == null || current == null || baseline <= 0) return { label: '—', tone: 'none' };
  const ratio = current / baseline;
  const label = ratio >= 10 ? `${Math.round(ratio)}x` : `${ratio.toFixed(1)}x`;
  return { label, tone: ratio >= 1.5 ? 'up' : ratio < 0.9 ? 'down' : 'flat' };
}

const TONE = {
  none: 'text-neutral-700',
  up: 'rounded-full border border-emerald-700 px-1.5 text-emerald-400',
  flat: 'rounded-full border border-neutral-700 px-1.5 text-neutral-400',
  down: 'rounded-full border border-red-900 px-1.5 text-red-400',
} as const;

export default function SinceStar(props: { baseline: number | null; current: number | null; starredAt: string | null }) {
  const pill = sinceStarPill(props.baseline, props.current);
  const ageH = props.starredAt ? (Date.now() - new Date(props.starredAt).getTime()) / 3_600_000 : null;
  const age = ageH == null ? null : ageH < 24 ? `${Math.round(ageH)}h` : `${(ageH / 24).toFixed(1)}d`;
  return (
    <div className="text-xs">
      <span className={TONE[pill.tone]}>{pill.label}</span>
      {age && <div className="mt-0.5 text-[10px] text-neutral-600">★ {age} ago</div>}
    </div>
  );
}
