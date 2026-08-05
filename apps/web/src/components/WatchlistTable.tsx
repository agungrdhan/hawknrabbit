'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import type { ApiRow } from '@/hooks/useTokenPolling';
import { usd, ageLabel, freshness, volMc, shortCa } from '@/lib/format';
import { TokenAvatar } from './DashboardTable';
import CopyCA from './CopyCA';
import Sparkline from './Sparkline';
import AthCell from './AthCell';
import AccumPill from './AccumPill';
import QualityBadge from './QualityBadge';
import StarButton from './StarButton';
import SinceStar from './SinceStar';

const GRID = 'grid grid-cols-[40px_2.4fr_90px_64px_80px_90px_80px_70px_110px_60px_44px_60px_90px] gap-x-2 px-2 items-center';

const HEADERS = ['★', 'Token', 'Since ★', '24h', 'Conviction', 'MCap', 'Liq', 'Vol/MC', 'ATH', 'Accum', 'Q', 'Age', 'As of'];

/** Lightweight 20s poll of /api/watchlist, modeled on useTokenPolling's fetch skeleton
 *  minus filters/deltas -- the watchlist is small and uncapped, no diffing needed. */
function useWatchlistPolling(intervalMs = 20_000) {
  const [rows, setRows] = useState<ApiRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  const loadRef = useRef<() => void>(() => {});

  useEffect(() => {
    let alive = true;

    async function load() {
      if (document.visibilityState === 'hidden') { setLoading(false); return; }
      if (inFlight.current) return; // never overlap
      const ctl = new AbortController();
      inFlight.current = ctl;
      try {
        const res = await fetch('/api/watchlist', { cache: 'no-store', signal: ctl.signal });
        if (!alive) return;
        if (!res.ok) { setError(`refresh failed (${res.status})`); return; }
        const data = (await res.json()) as { rows: ApiRow[]; serverTime: string };
        if (!alive) return;
        setRows(data.rows);
        setError(null);
      } catch (e) {
        if (alive && (e as Error).name !== 'AbortError') setError('refresh failed (network)');
      } finally {
        if (inFlight.current === ctl) inFlight.current = null;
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
  }, [intervalMs]);

  const refresh = useCallback(() => loadRef.current(), []);
  return { rows, loading, error, refresh };
}

export default function WatchlistTable() {
  const { rows, loading, error, refresh } = useWatchlistPolling();

  return (
    <div className="space-y-2">
      {error && (
        <div className="rounded border border-red-900 bg-red-950/60 px-3 py-1.5 text-xs text-red-300">
          {error} · retrying
        </div>
      )}

      <div className={`${GRID} text-[11px] uppercase text-neutral-500 border-b border-neutral-800 pb-1 select-none`}>
        {HEADERS.map((h) => (
          <span key={h}>{h}</span>
        ))}
      </div>

      {loading ? (
        <div className="space-y-1 pt-1">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-[30px] rounded bg-neutral-900 animate-pulse" />
          ))}
        </div>
      ) : rows.length === 0 && !error ? (
        <div className="py-16 text-center text-sm text-neutral-500">
          Nothing starred yet — hit ☆ on any row to start tracking it here.
        </div>
      ) : (
        <div>
          {rows.map((r) => {
            const fr = freshness(r.scoreTs ?? r.snapshotTs);
            return (
              <Link key={r.ca} href={`/token/${r.ca}`}
                className={`${GRID} text-xs border-b border-neutral-900 hover:bg-neutral-900 py-1.5`}>
                <div><StarButton ca={r.ca} watchlisted={r.watchlist} onToggled={refresh} /></div>
                <div className="flex items-center gap-2 min-w-0">
                  <TokenAvatar imageUrl={r.imageUrl} symbol={r.symbol} />
                  <div className="min-w-0">
                    <div className="truncate">
                      <span className="text-neutral-200">{r.symbol}</span>{' '}
                      <span className="text-neutral-600">{r.name}</span>
                    </div>
                    <div className="flex items-center gap-1 font-mono text-[10px] text-neutral-600">
                      {shortCa(r.ca)}
                      <CopyCA ca={r.ca} compact />
                    </div>
                  </div>
                </div>
                <div><SinceStar baseline={r.watchPriceUsd} current={r.priceUsd} starredAt={r.watchlistedAt} /></div>
                <div><Sparkline values={r.spark} dir={r.sparkDir} /></div>
                <div className={r.conviction != null && r.conviction >= 60 ? 'text-emerald-400' : 'text-neutral-300'}>
                  {r.conviction != null ? r.conviction.toFixed(0) : '—'}
                </div>
                <div>{usd(r.mcap)}</div>
                <div>{usd(r.liquidityUsd)}</div>
                <div>{volMc(r.volume24h, r.mcap)}</div>
                <div><AthCell athMcap={r.athMcapObserved} mcap={r.mcap} /></div>
                <div><AccumPill status={r.accumStatus} /></div>
                <div><QualityBadge quality={r.quality} /></div>
                <div>{ageLabel(r.pairCreatedAt, r.firstSeenAt)}</div>
                <div className={fr.stale ? 'text-red-400' : 'text-neutral-500'}>{fr.label}</div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
