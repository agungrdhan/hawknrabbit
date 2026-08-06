'use client';
import { viewTabPatch, type Filters, type McapBand } from '@/lib/filters';

const BAND_LABELS: Record<McapBand, string> = {
  any: 'Any mcap', lt100k: '< $100K', '100k-1m': '$100K–1M', '1m-10m': '$1M–10M', gt10m: '> $10M',
};

const TABS: { v: Filters['view']; label: string }[] = [
  { v: 'earlystage', label: 'Early Stage' }, { v: 'postdump', label: 'Post-Dump' }, { v: 'all', label: 'All' },
];

export default function FilterBar(props: {
  filters: Filters; onChange: (f: Filters) => void; total: number; shown: number;
}) {
  const { filters: f, onChange } = props;
  const set = (patch: Partial<Filters>) => onChange({ ...f, ...patch });
  return (
    <div className="flex flex-wrap items-center gap-3 text-xs text-neutral-400">
      <div className="flex gap-1">
        {TABS.map((t) => (
          // viewTabPatch (lib/filters.ts) carries the Safety auto-set that comes with a
          // tab switch (user-ratified 2026-08-06) -- only fires when actually changing tabs.
          <button key={t.v} onClick={() => { if (t.v !== f.view) set(viewTabPatch(t.v)); }}
            className={`rounded border px-2 py-0.5 ${f.view === t.v
              ? 'border-emerald-700 text-emerald-400' : 'border-neutral-700 text-neutral-500 hover:text-neutral-300'}`}>
            {t.label}
          </button>
        ))}
      </div>
      <label className="flex items-center gap-1">Safety
        <select value={f.safety} onChange={(e) => set({ safety: e.target.value as Filters['safety'] })}
          className="bg-neutral-900 border border-neutral-700 rounded px-1">
          <option value="notfailed">Not failed</option>
          <option value="all">All</option>
          <option value="passed">Passed only</option>
          <option value="failed">Failed list</option>
        </select>
      </label>
      <label className="flex items-center gap-1">MCap
        <select value={f.mcapBand} onChange={(e) => set({ mcapBand: e.target.value as McapBand })}
          className="bg-neutral-900 border border-neutral-700 rounded px-1">
          {Object.entries(BAND_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-1">Min liq $
        <input type="number" min={0} value={f.minLiq ?? ''} placeholder="any"
          onChange={(e) => set({ minLiq: e.target.value === '' ? null : Number(e.target.value) })}
          className="w-20 bg-neutral-900 border border-neutral-700 rounded px-1" />
      </label>
      <label className="flex items-center gap-1">Max age h
        <input type="number" min={0} value={f.maxAgeHours ?? ''} placeholder="any"
          onChange={(e) => set({ maxAgeHours: e.target.value === '' ? null : Number(e.target.value) })}
          className="w-16 bg-neutral-900 border border-neutral-700 rounded px-1" />
      </label>
      <label className="flex items-center gap-1">Min score
        <input type="number" min={0} max={100} value={f.minScore}
          onChange={(e) => set({ minScore: Number(e.target.value) })}
          className="w-14 bg-neutral-900 border border-neutral-700 rounded px-1" />
      </label>
      <label className="flex items-center gap-1">Accum ≥
        <select value={f.accumMin} onChange={(e) => set({ accumMin: e.target.value as Filters['accumMin'] })}
          className="bg-neutral-900 border border-neutral-700 rounded px-1">
          <option value="any">Any</option>
          <option value="watch">Watch</option>
          <option value="accumulation">ACC</option>
          <option value="high_confidence">HIGH</option>
        </select>
      </label>
      <span className="text-neutral-600">
        {f.accumMin !== 'any' && f.view === 'earlystage'
          ? `showing ${props.shown} accum-flagged (quality-screened) · ${props.total} tracked · refreshes 20s`
          : f.accumMin !== 'any'
            ? `showing ${props.shown} accum-flagged · ${props.total} tracked · refreshes 20s`
            : f.view === 'earlystage'
              ? `showing ${props.shown} quality-screened · ${props.total} tracked · refreshes 20s`
              : f.view === 'postdump'
                ? `showing ${props.shown} post-dump candidates · ${props.total} tracked · refreshes 20s`
                : `showing ${props.shown} of top-200 window · ${props.total} tracked · refreshes 20s`}
      </span>
    </div>
  );
}
