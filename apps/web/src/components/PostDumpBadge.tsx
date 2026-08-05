/** Post-dump verdict pill: ✓ pass · ? unchecked · ✗ fail (All view surfaces early-stage instead). */
export default function PostDumpBadge({ status }: { status: string | null }) {
  if (status === 'pass') return <span className="rounded-full border border-emerald-700 px-1.5 text-xs text-emerald-400">✓</span>;
  if (status === 'fail') return <span className="rounded-full border border-red-800 px-1.5 text-xs text-red-400">✗</span>;
  if (status === 'unchecked') return <span className="text-xs text-neutral-500">?</span>;
  return <span className="text-xs text-neutral-700">—</span>;
}
