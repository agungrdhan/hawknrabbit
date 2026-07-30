'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { usd, ageLabel, freshness } from '@/lib/format';

interface Row {
  ca: string; name: string; symbol: string; pairCreatedAt: string | null; firstSeenAt: string;
  mcap: number | null; liquidityUsd: number | null; volume24h: number | null; snapshotTs: string | null;
  conviction: number | null; subScores: Record<string, number> | null;
  completeness: { active: number; total: number } | null; scoreTs: string | null;
  hardFail: boolean | null;
  safetyPassed: boolean | null; failReasons: string[]; safetyTs: string | null;
}

export default function DashboardTable() {
  const [rows, setRows] = useState<Row[]>([]);
  const [safety, setSafety] = useState<'notfailed' | 'all' | 'passed' | 'failed'>('notfailed');
  const [minScore, setMinScore] = useState(0);
  const parentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    async function load() {
      const qs = new URLSearchParams();
      if (safety !== 'notfailed') qs.set('safety', safety);
      if (minScore > 0) qs.set('minScore', String(minScore));
      const res = await fetch(`/api/tokens?${qs.toString()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (alive) setRows(data.rows);
    }
    load();
    const id = setInterval(load, 20_000);
    return () => { alive = false; clearInterval(id); };
  }, [safety, minScore]);

  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 34,
    overscan: 12,
  });

  const cols = useMemo(
    () => ['#', 'Token', 'Conviction', 'Complete', 'MCap', 'Liq', 'Vol/MC', 'Age', 'Safety', 'As of'],
    [],
  );

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-4 text-xs text-neutral-400">
        <label className="flex items-center gap-1">
          Safety
          <select value={safety} onChange={(e) => setSafety(e.target.value as typeof safety)}
            className="bg-neutral-900 border border-neutral-700 rounded px-1">
            <option value="notfailed">Not failed</option>
            <option value="all">All</option>
            <option value="passed">Passed only</option>
            <option value="failed">Failed list</option>
          </select>
        </label>
        <label className="flex items-center gap-1">
          Min score
          <input type="number" value={minScore} min={0} max={100}
            onChange={(e) => setMinScore(Number(e.target.value))}
            className="w-16 bg-neutral-900 border border-neutral-700 rounded px-1" />
        </label>
        <span className="text-neutral-600">{rows.length} tokens · refreshes 20s</span>
      </div>

      <div className="grid grid-cols-[40px_2fr_90px_80px_90px_80px_70px_60px_110px_90px] gap-x-2 px-2 text-[11px] uppercase text-neutral-500 border-b border-neutral-800 pb-1">
        {cols.map((c) => <div key={c}>{c}</div>)}
      </div>

      <div ref={parentRef} className="h-[70vh] overflow-auto">
        <div style={{ height: virt.getTotalSize(), position: 'relative' }}>
          {virt.getVirtualItems().map((vi) => {
            const r = rows[vi.index]!;
            const volMc = r.mcap && r.volume24h ? (r.volume24h / r.mcap).toFixed(2) : '—';
            const fr = freshness(r.scoreTs ?? r.snapshotTs);
            return (
              <a key={r.ca} href={`/token/${r.ca}`}
                className="grid grid-cols-[40px_2fr_90px_80px_90px_80px_70px_60px_110px_90px] gap-x-2 px-2 items-center text-xs border-b border-neutral-900 hover:bg-neutral-900"
                style={{ position: 'absolute', top: vi.start, height: 34, width: '100%' }}>
                <div className="text-neutral-600">{vi.index + 1}</div>
                <div className="truncate"><span className="text-neutral-200">{r.symbol}</span> <span className="text-neutral-600">{r.name}</span></div>
                <div className={r.conviction && r.conviction >= 60 ? 'text-emerald-400' : 'text-neutral-300'}>
                  {r.conviction != null ? r.conviction.toFixed(0) : '—'}
                </div>
                <div className="text-neutral-500">{r.completeness ? `${r.completeness.active}/${r.completeness.total}` : '—'}</div>
                <div>{usd(r.mcap)}</div>
                <div>{usd(r.liquidityUsd)}</div>
                <div>{volMc}</div>
                <div>{ageLabel(r.pairCreatedAt, r.firstSeenAt)}</div>
                <div className={
                  r.hardFail || r.failReasons.length ? 'text-red-400'
                  : r.safetyPassed === true ? 'text-emerald-400'
                  : r.safetyPassed === false ? 'text-amber-400'
                  : 'text-neutral-500'
                }>
                  {r.hardFail || r.failReasons.length ? 'FAIL'
                    : r.safetyPassed === true ? 'pass'
                    : r.safetyPassed === false ? 'partial'
                    : 'unchecked'}
                </div>
                <div className={fr.stale ? 'text-red-400' : 'text-neutral-500'}>{fr.label}</div>
              </a>
            );
          })}
        </div>
      </div>
    </div>
  );
}
