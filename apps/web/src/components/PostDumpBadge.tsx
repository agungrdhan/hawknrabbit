/** Post-dump verdict pill: ✓ pass · ? unchecked · ✗ fail (All view surfaces early-stage instead).
 *  Amendment (2026-08-06): `zoneWatch` renders a neutral "no floor yet" tag instead of the
 *  ✗ -- in-band tokens (drawdown met) missing only bottoming structure, surfaced greyed. */
export default function PostDumpBadge({ status, zoneWatch }: { status: string | null; zoneWatch?: boolean }) {
  if (zoneWatch) {
    return (
      <span
        className="rounded-full border border-amber-800 px-1.5 text-[10px] text-amber-400"
        title="In the 80–85% zone — no bottoming structure yet"
      >
        no floor yet
      </span>
    );
  }
  if (status === 'pass') return <span className="rounded-full border border-emerald-700 px-1.5 text-xs text-emerald-400">✓</span>;
  if (status === 'fail') return <span className="rounded-full border border-red-800 px-1.5 text-xs text-red-400">✗</span>;
  if (status === 'unchecked') return <span className="text-xs text-neutral-500">?</span>;
  return <span className="text-xs text-neutral-700">—</span>;
}
