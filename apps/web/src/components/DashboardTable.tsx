'use client';
import { memo, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  createColumnHelper, getCoreRowModel, getSortedRowModel,
  useReactTable, type SortingState,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useTokenPolling, type ApiRow } from '@/hooks/useTokenPolling';
import { DEFAULT_FILTERS, type Filters } from '@/lib/filters';
import type { RowDelta } from '@/lib/diff';
import { usd, ageLabel, freshness, volMc, shortCa, compactNum } from '@/lib/format';
import FilterBar from './FilterBar';
import CompletenessPill from './CompletenessPill';
import AccumPill from './AccumPill';
import QualityBadge from './QualityBadge';
import PostDumpBadge from './PostDumpBadge';
import CopyCA from './CopyCA';
import BubblesButton, { useBubblesLightbox } from './BubblesHover';
import Sparkline from './Sparkline';
import AthCell from './AthCell';
import StarButton from './StarButton';

const GRID = 'grid grid-cols-[56px_2.4fr_64px_80px_90px_60px_90px_110px_80px_70px_70px_70px_60px_56px_44px_60px_100px_90px] gap-x-2 px-2 items-center';
const NEW_BADGE_MS = 5 * 60_000;
const FLASH_MS = 4_000;

export function TokenAvatar({ imageUrl, symbol }: { imageUrl: string | null; symbol: string }) {
  return (
    <>
      {imageUrl && (
        <img
          src={imageUrl}
          alt=""
          className="h-6 w-6 rounded-full flex-shrink-0"
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={(e) => {
            e.currentTarget.style.display = 'none';
            e.currentTarget.nextElementSibling?.classList.remove('hidden');
          }}
        />
      )}
      <div
        className={`h-6 w-6 rounded-full bg-neutral-800 border border-neutral-700 grid place-items-center text-[10px] text-neutral-400 flex-shrink-0 ${imageUrl ? 'hidden' : ''}`}
      >
        {symbol[0] ?? '?'}
      </div>
    </>
  );
}

function deltaClass(d: number | null | undefined, now: number, changedAt?: number): string {
  if (d == null || changedAt == null || now - changedAt > FLASH_MS) return '';
  return d > 0 ? 'delta-up' : 'delta-down';
}

const col = createColumnHelper<ApiRow>();

const TableRow = memo(function TableRow(props: {
  r: ApiRow; rank: number; delta: RowDelta | undefined; now: number;
  onPreview: (ca: string) => void; onPreviewCancel: () => void; onToggled: () => void;
  style: CSSProperties; view: Filters['view'];
}) {
  const { r, rank, delta, now, style, view } = props;
  const fr = freshness(r.scoreTs ?? r.snapshotTs);
  const isNew = delta?.isNew || now - new Date(r.firstSeenAt).getTime() < NEW_BADGE_MS;
  return (
    <Link href={`/token/${r.ca}`} style={style}
      className={`${GRID} text-xs border-b border-neutral-900 hover:bg-neutral-900 absolute w-full`}>
      <div className="text-neutral-600 flex items-center gap-1">
        {rank + 1}
        {delta?.rankDelta != null && (
          <span className={delta.rankDelta > 0 ? 'text-emerald-500' : 'text-red-500'}>
            {delta.rankDelta > 0 ? `↑${delta.rankDelta}` : `↓${-delta.rankDelta}`}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2 min-w-0">
        <StarButton ca={r.ca} watchlisted={r.watchlist} onToggled={props.onToggled} />
        <TokenAvatar imageUrl={r.imageUrl} symbol={r.symbol} />
        <div className="min-w-0">
          <div className="truncate">
            <span className="text-neutral-200">{r.symbol}</span>{' '}
            <span className="text-neutral-600">{r.name}</span>
            {isNew && <span className="ml-1 rounded bg-amber-900/70 border border-amber-700 px-1 text-[10px] text-amber-300">NEW</span>}
          </div>
          <div className="flex items-center gap-1 font-mono text-[10px] text-neutral-600">
            {shortCa(r.ca)}
            <CopyCA ca={r.ca} compact />
            <BubblesButton ca={r.ca} onPreview={props.onPreview} onPreviewCancel={props.onPreviewCancel} />
          </div>
        </div>
      </div>
      <div><Sparkline values={r.spark} dir={r.sparkDir} /></div>
      <div className={`${r.conviction != null && r.conviction >= 60 ? 'text-emerald-400' : 'text-neutral-300'} ${deltaClass(delta?.convictionDelta, now, delta?.changedAt)}`}>
        {r.conviction != null ? r.conviction.toFixed(0) : '—'}
      </div>
      <div className={r.momentum6h == null ? 'text-neutral-600' : r.momentum6h > 0 ? 'text-emerald-400' : r.momentum6h < 0 ? 'text-red-400' : 'text-neutral-500'}>
        {r.momentum6h == null ? '—' : `${r.momentum6h > 0 ? '+' : ''}${r.momentum6h.toFixed(0)}`}
      </div>
      <div><CompletenessPill c={r.completeness} /></div>
      <div className={deltaClass(delta?.mcapDelta, now, delta?.changedAt)}>{usd(r.mcap)}</div>
      <div><AthCell athMcap={r.athMcapObserved} mcap={r.mcap} /></div>
      <div className={deltaClass(delta?.liquidityDelta, now, delta?.changedAt)}>{usd(r.liquidityUsd)}</div>
      <div className={deltaClass(delta?.volumeDelta, now, delta?.changedAt)}>{volMc(r.volume24h, r.mcap)}</div>
      <div>{r.quality?.avgBuyUsd != null ? usd(r.quality.avgBuyUsd) : '—'}</div>
      <div>{compactNum(r.txns24h)}</div>
      <div className={r.trackedWallets == null ? 'text-neutral-600' : r.trackedWallets > 0 ? 'text-emerald-400' : 'text-neutral-500'}>
        {r.trackedWallets == null ? '—' : r.trackedWallets}
      </div>
      <div><AccumPill status={r.accumStatus} /></div>
      <div>{view === 'postdump' ? <PostDumpBadge status={r.postDumpStatus} /> : <QualityBadge quality={r.quality} />}</div>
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
    </Link>
  );
}, (a, b) => a.r === b.r && a.delta === b.delta && a.rank === b.rank && a.style.transform === b.style.transform && a.now === b.now && a.view === b.view);

export default function DashboardTable() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const [filters, setFilters] = useState<Filters>(() => {
    const v = searchParams.get('view');
    return { ...DEFAULT_FILTERS, view: v === 'postdump' || v === 'all' ? v : 'earlystage' };
  });
  const onFiltersChange = useCallback((f: Filters) => {
    setFilters(f);
    const qs = new URLSearchParams(window.location.search);
    if (f.view === 'earlystage') qs.delete('view'); else qs.set('view', f.view);
    router.replace(`${pathname}${qs.size ? `?${qs}` : ''}`, { scroll: false });
  }, [router, pathname]);
  const { rows, deltas, total, loading, error, lastGoodAt, fetching, refresh } = useTokenPolling(filters);
  const { requestPreview, cancelPreview, lightbox } = useBubblesLightbox();
  const [sorting, setSorting] = useState<SortingState>([{ id: 'conviction', desc: true }]);
  const parentRef = useRef<HTMLDivElement>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowTick(Date.now()), 15_000);
    return () => clearInterval(id);
  }, []);
  const now = nowTick;

  const columns = useMemo(() => [
    col.accessor('conviction', { id: 'conviction', header: 'Conviction', sortUndefined: 'last' }),
    col.accessor('momentum6h', { id: 'momentum6h', header: 'Δ6h', sortUndefined: 'last' }),
    col.accessor('symbol', { id: 'symbol', header: 'Token' }),
    col.accessor('mcap', { id: 'mcap', header: 'MCap', sortUndefined: 'last' }),
    col.accessor('liquidityUsd', { id: 'liquidityUsd', header: 'Liq', sortUndefined: 'last' }),
    col.accessor('volume24h', { id: 'volume24h', header: 'Vol', sortUndefined: 'last' }),
    col.accessor((r) => new Date(r.pairCreatedAt ?? r.firstSeenAt).getTime(), { id: 'age', header: 'Age' }),
  ], []);

  const table = useReactTable({
    data: rows, columns,
    state: { sorting }, onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(), getSortedRowModel: getSortedRowModel(),
  });
  const sorted = table.getRowModel().rows;

  const virt = useVirtualizer({
    count: sorted.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 44,
    overscan: 12,
  });

  const headers: { id: string; label: string; sortable: boolean }[] = [
    { id: 'rank', label: '#', sortable: false },
    { id: 'symbol', label: 'Token', sortable: true },
    { id: 'spark', label: '24h', sortable: false },
    { id: 'conviction', label: 'Conviction', sortable: true },
    { id: 'momentum6h', label: 'Δ6h', sortable: true },
    { id: 'complete', label: 'Complete', sortable: false },
    { id: 'mcap', label: 'MCap', sortable: true },
    { id: 'ath', label: 'ATH', sortable: false },
    { id: 'liquidityUsd', label: 'Liq', sortable: true },
    { id: 'volume24h', label: 'Vol/MC', sortable: true },
    { id: 'avgBuy', label: 'AvgBuy', sortable: false },
    { id: 'txns24h', label: 'Txns', sortable: false },
    { id: 'trackedWallets', label: '🐋', sortable: false },
    { id: 'accum', label: 'Accum', sortable: false },
    { id: 'q', label: 'Q', sortable: false },
    { id: 'age', label: 'Age', sortable: true },
    { id: 'safety', label: 'Safety', sortable: false },
    { id: 'asof', label: 'As of', sortable: false },
  ];

  function toggleSort(id: string, sortable: boolean) {
    if (!sortable) return;
    setSorting((s) => {
      const cur = s[0];
      if (cur?.id === id) return [{ id, desc: !cur.desc }];
      return [{ id, desc: true }];
    });
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <FilterBar filters={filters} onChange={onFiltersChange} total={total} shown={rows.length} />
        <button onClick={refresh} disabled={fetching} title="Refresh now"
          className="rounded border border-neutral-700 px-2 py-0.5 text-xs text-neutral-400 hover:text-neutral-200 disabled:opacity-50">
          <span className={fetching ? 'inline-block animate-spin' : ''}>⟳</span> refresh
        </button>
      </div>

      {error && (
        <div className="rounded border border-red-900 bg-red-950/60 px-3 py-1.5 text-xs text-red-300">
          {error} · retrying — last good data {lastGoodAt ? `${Math.round((now - lastGoodAt) / 1000)}s ago` : 'never'}
        </div>
      )}

      <div className={`${GRID} text-[11px] uppercase text-neutral-500 border-b border-neutral-800 pb-1 select-none`}>
        {headers.map((h) => (
          <button key={h.id} onClick={() => toggleSort(h.id, h.sortable)}
            className={`text-left ${h.sortable ? 'cursor-pointer hover:text-neutral-300' : 'cursor-default'}`}>
            {h.label}
            {sorting[0]?.id === h.id && (sorting[0].desc ? ' ▾' : ' ▴')}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-1 pt-1">
          {Array.from({ length: 10 }, (_, i) => (
            <div key={i} className="h-[30px] rounded bg-neutral-900 animate-pulse" />
          ))}
        </div>
      ) : rows.length === 0 && !error && filters.accumMin !== 'any' && filters.view === 'earlystage' ? (
        <div className="py-16 text-center text-sm text-neutral-500">
          No accum-flagged tokens survive the Quality screen.
          <p className="mt-1 text-xs text-neutral-600">
            Switch View to All to see them.
          </p>
        </div>
      ) : rows.length === 0 && !error && filters.accumMin !== 'any' ? (
        <div className="py-16 text-center text-sm text-neutral-500">
          No tokens at this accumulation level yet.
          <p className="mt-1 text-xs text-neutral-600">
            The detector flags accumulation/watch as data accumulates — try Watch, or Any to clear.
          </p>
        </div>
      ) : rows.length === 0 && !error && filters.view === 'postdump' ? (
        <div className="py-16 text-center text-sm text-neutral-500">
          No tokens in the post-dump zone yet.
          <p className="mt-1 text-xs text-neutral-600">
            The detector scans for coins down 90–95% from ATH with bottoming structure — candidates appear as the detector cycles (~10min).
          </p>
        </div>
      ) : rows.length === 0 && !error && filters.view === 'earlystage' && filters.accumMin === 'any' ? (
        <div className="py-16 text-center text-sm text-neutral-500">
          No tokens meet the quality criteria yet.
          <p className="mt-1 text-xs text-neutral-600">
            Market criteria (liq/vol/txns) always apply; GMGN criteria show as ? until data arrives —
            if GMGN is blocked (see server logs), rows are screened on market criteria only.
            Switch View to All to see everything.
          </p>
        </div>
      ) : rows.length === 0 && !error ? (
        <div className="py-16 text-center text-sm text-neutral-500">
          No tokens yet.
          <p className="mt-1 text-xs text-neutral-600">
            Is the orchestrator running? <code className="text-neutral-500">npm run orchestrator</code> (seeds optional — the feed firehose discovers tokens automatically)
          </p>
        </div>
      ) : (
        <div ref={parentRef} className="h-[70vh] overflow-auto">
          <div style={{ height: virt.getTotalSize(), position: 'relative' }}>
            {virt.getVirtualItems().map((vi) => {
              const r = sorted[vi.index]!.original;
              return (
                <TableRow key={r.ca} r={r} rank={vi.index} delta={deltas.get(r.ca)} now={now} view={filters.view}
                  onPreview={requestPreview} onPreviewCancel={cancelPreview} onToggled={refresh}
                  style={{ position: 'absolute', top: 0, transform: `translateY(${vi.start}px)`, height: 44 }} />
              );
            })}
          </div>
        </div>
      )}
      {lightbox}
    </div>
  );
}
