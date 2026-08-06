'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { diffRows, type RowDelta } from '@/lib/diff';
import { buildQuery, type Filters } from '@/lib/filters';

// Mirrored from packages/core/src/scoring/quality.ts (same pattern as TokenSeries in
// useSeries.ts) — plain JSON shapes returned by the route, not imported from core.
export type QualityCriterionKey = 'top10' | 'bundler' | 'phishing' | 'insiders' | 'holders'
  | 'freshWallets' | 'bundledWallets' | 'liquidity' | 'volume' | 'txns';
export type QualityCriterionStatus = 'met' | 'violated' | 'unchecked';
export interface QualityResult {
  verdict: 'pass' | 'fail' | 'unchecked';
  // M9: the dashboard list route (apps/web/app/api/tokens/route.ts) strips `criteria`
  // from its response — only the token detail page's server-side fetch carries the full
  // breakdown. Optional here so this mirror matches what actually arrives over the wire.
  criteria?: Record<QualityCriterionKey, { status: QualityCriterionStatus; detail: string }>;
  redFlags: { freshRatio: boolean; bundledRatio: boolean };
  avgBuyUsd: number | null;
}

export interface ApiRow {
  ca: string; name: string; symbol: string;
  pairCreatedAt: string | null; firstSeenAt: string; watchlist: boolean;
  watchlistedAt: string | null; watchPriceUsd: number | null;
  priceUsd: number | null; mcap: number | null; liquidityUsd: number | null; volume24h: number | null;
  athMcapObserved: number | null;
  snapshotTs: string | null; conviction: number | null; momentum6h: number | null;
  subScores: Record<string, number> | null;
  completeness: { active: number; total: number } | null; scoreTs: string | null;
  safetyPassed: boolean | null; hardFail: boolean | null; failReasons: string[]; safetyTs: string | null;
  imageUrl: string | null; txns24h: number | null; trackedWallets: number | null;
  accumStatus: string | null;
  postDumpStatus: string | null;
  postDumpZoneWatch: boolean | null;
  spark: number[] | null; sparkDir: 'up' | 'down' | 'flat' | null;
  quality: QualityResult | null;
}

export function useTokenPolling(filters: Filters, intervalMs = 20_000) {
  const [rows, setRows] = useState<ApiRow[]>([]);
  const [deltas, setDeltas] = useState<Map<string, RowDelta>>(new Map());
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastGoodAt, setLastGoodAt] = useState<number | null>(null);
  const [fetching, setFetching] = useState(false);
  const prevRef = useRef<ApiRow[] | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  const loadRef = useRef<() => void>(() => {});

  useEffect(() => {
    let alive = true;
    prevRef.current = null; // filter change = fresh baseline, no false deltas

    async function load() {
      if (document.visibilityState === 'hidden') { setLoading(false); return; }
      if (inFlight.current) return; // never overlap
      const ctl = new AbortController();
      inFlight.current = ctl;
      setFetching(true);
      try {
        const res = await fetch(`/api/tokens?${buildQuery(filters)}`, {
          cache: 'no-store', signal: ctl.signal,
        });
        if (!alive) return;
        if (!res.ok) { setError(`refresh failed (${res.status})`); return; }
        const data = (await res.json()) as { rows: ApiRow[]; total: number };
        if (!alive) return;
        // Preserve object identity for rows whose content is unchanged, so the
        // memo'd row component actually skips re-rendering them on each poll.
        // JSON compare is fine at 200 rows / 20s cadence.
        const prevByCa = new Map((prevRef.current ?? []).map((r) => [r.ca, r]));
        const nextRows = data.rows.map((n) => {
          const p = prevByCa.get(n.ca);
          return p && JSON.stringify(p) === JSON.stringify(n) ? p : n;
        });
        setDeltas(diffRows(prevRef.current, nextRows, Date.now()));
        prevRef.current = nextRows;
        setRows(nextRows);
        setTotal(data.total);
        setError(null);
        setLastGoodAt(Date.now());
      } catch (e) {
        if (alive && (e as Error).name !== 'AbortError') setError('refresh failed (network)');
      } finally {
        if (inFlight.current === ctl) {
          inFlight.current = null;
          setFetching(false); // only the OWNING fetch may clear it — an aborted
          // stale fetch's finally must not flip fetching while a newer one is live
        }
        if (alive) setLoading(false);
      }
    }

    loadRef.current = () => void load();
    void load();
    const id = setInterval(() => void load(), intervalMs);
    const onVisible = () => { if (document.visibilityState === 'visible') void load(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
      inFlight.current?.abort();
      inFlight.current = null;
    };
  }, [filters, intervalMs]);

  const refresh = useCallback(() => loadRef.current(), []);

  return { rows, deltas, total, loading, error, lastGoodAt, fetching, refresh };
}
