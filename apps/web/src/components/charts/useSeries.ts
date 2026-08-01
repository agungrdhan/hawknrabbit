'use client';
import { useEffect, useState } from 'react';

export type SeriesPoint = [number, number];
export interface TokenSeries {
  hours: number;
  price: SeriesPoint[]; liquidity: SeriesPoint[]; volume: SeriesPoint[];
  holders: SeriesPoint[]; conviction: SeriesPoint[]; smartInflow: SeriesPoint[];
}
export type Hours = 24 | 168 | 336;

export function useSeries(ca: string, hours: Hours) {
  const [data, setData] = useState<TokenSeries | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [retryNonce, setRetryNonce] = useState(0);

  useEffect(() => {
    let alive = true;
    const ctl = new AbortController();
    setLoading(true);
    setError(null);
    fetch(`/api/token/${ca}/series?hours=${hours}`, { cache: 'no-store', signal: ctl.signal })
      .then(async (res) => {
        if (!alive) return;
        if (!res.ok) throw new Error(`series fetch failed (${res.status})`);
        setData((await res.json()) as TokenSeries);
      })
      .catch((e) => { if (alive && (e as Error).name !== 'AbortError') setError((e as Error).message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; ctl.abort(); };
  }, [ca, hours, retryNonce]);

  return { data, error, loading, retry: () => setRetryNonce((n) => n + 1) };
}
