export type AccumStatus = 'none' | 'watch' | 'accumulation' | 'high_confidence' | string;

/** Shared pill for the dashboard column + token-detail status line.
 *  — / null / 'none': muted dash. 'watch': neutral text, never a pill (never alerts).
 *  'accumulation': emerald pill. 'high_confidence': bold emerald pill. */
export default function AccumPill({ status }: { status: AccumStatus | null }) {
  if (status == null || status === 'none') return <span className="text-neutral-600">—</span>;
  if (status === 'watch') return <span className="text-neutral-500">watch</span>;
  if (status === 'high_confidence') {
    return (
      <span className="inline-block rounded-full border px-1.5 text-[10px] leading-4 font-bold bg-emerald-900/60 text-emerald-200 border-emerald-600">
        HIGH
      </span>
    );
  }
  if (status === 'accumulation') {
    return (
      <span className="inline-block rounded-full border px-1.5 text-[10px] leading-4 bg-emerald-900/60 text-emerald-300 border-emerald-700">
        ACC
      </span>
    );
  }
  return <span className="text-neutral-600">—</span>;
}
