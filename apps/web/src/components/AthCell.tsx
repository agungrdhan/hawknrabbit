import { memo } from 'react';
import { usd } from '@/lib/format';

/** Drawdown pill tone; 90–95 inclusive mirrors DEFAULT_POSTDUMP_CONFIG's band (client-side
 *  copy — a config change must update this too, same tradeoff as the checklist labels). */
export function athPill(athMcap: number | null, mcap: number | null):
  { label: string; tone: 'none' | 'near' | 'zone' | 'down' } {
  if (athMcap == null || mcap == null || athMcap <= 0) return { label: '—', tone: 'none' };
  const pct = (1 - mcap / athMcap) * 100;
  if (pct < 5) return { label: '≈ATH', tone: 'near' };
  const label = `↓${pct.toFixed(0)}%`;
  return { label, tone: pct >= 90 && pct <= 95 ? 'zone' : 'down' };
}

const TONE = {
  none: 'text-neutral-700',
  near: 'rounded-full border border-neutral-700 px-1.5 text-neutral-400',
  zone: 'rounded-full border border-emerald-700 px-1.5 text-emerald-400',
  down: 'rounded-full border border-red-900 px-1.5 text-red-400',
} as const;

export default memo(function AthCell({ athMcap, mcap }: { athMcap: number | null; mcap: number | null }) {
  const pill = athPill(athMcap, mcap);
  if (pill.tone === 'none') return <span className="text-neutral-700">—</span>;
  return (
    <span className="flex items-center gap-1 text-xs">
      <span className="text-neutral-400">{usd(athMcap)}</span>
      <span className={TONE[pill.tone]}>{pill.label}</span>
    </span>
  );
});
