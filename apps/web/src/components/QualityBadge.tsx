import type { QualityResult } from '@/hooks/useTokenPolling';

/** ✓ pass · ? unchecked · ✗ fail (visible in All view only) + 🚩 ratio flags. */
export default function QualityBadge({ quality }: { quality: QualityResult | null }) {
  if (!quality) return <span className="text-neutral-700">—</span>;
  const flags = `${quality.redFlags.freshRatio ? '🚩' : ''}${quality.redFlags.bundledRatio ? '🚩' : ''}`;
  const core = quality.verdict === 'pass'
    ? <span className="rounded-full border border-emerald-700 px-1.5 text-emerald-400">✓</span>
    : quality.verdict === 'fail'
      ? <span className="rounded-full border border-red-800 px-1.5 text-red-400">✗</span>
      : <span className="text-neutral-500">?</span>;
  return <span className="flex items-center gap-0.5 text-xs">{core}{flags && <span title="fresh/bundled wallet ratio > 40% of holders">{flags}</span>}</span>;
}
