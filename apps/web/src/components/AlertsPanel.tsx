'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ageLabel } from '@/lib/format';

interface AlertRow {
  id: number;
  type: 'convergence' | 'momentum' | 'safety_break' | 'accumulation';
  tokenCa: string;
  ts: string;
  payload: Record<string, unknown>;
  acknowledged: boolean;
  dedupKey: string;
}

const ICON: Record<AlertRow['type'], string> = {
  convergence: '🐋',
  momentum: '📈',
  safety_break: '🚨',
  accumulation: '🧲',
};

function summarize(a: AlertRow): string {
  switch (a.type) {
    case 'convergence': {
      const wallets = (a.payload.wallets as string[] | undefined) ?? [];
      const windowH = a.payload.windowH as number | undefined;
      return `${wallets.length} wallet${wallets.length === 1 ? '' : 's'} in ${windowH ?? '?'}h`;
    }
    case 'momentum': {
      const delta = a.payload.delta as number | undefined;
      const windowH = a.payload.windowH as number | undefined;
      return `+${delta ?? '?'} conviction over ${windowH ?? '?'}h`;
    }
    case 'safety_break': {
      const reasons = (a.payload.reasons as string[] | undefined) ?? [];
      return reasons.length ? reasons.join(', ') : 'safety check failed';
    }
    case 'accumulation': {
      const status = (a.payload.status as string | undefined) ?? '?';
      const from = (a.payload.from as string | undefined) ?? '?';
      return `entered ${status} (from ${from})`;
    }
    default:
      return '';
  }
}

export default function AlertsPanel() {
  const [alerts, setAlerts] = useState<AlertRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [ackingId, setAckingId] = useState<number | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const res = await fetch('/api/alerts', { cache: 'no-store', signal });
      if (!res.ok) {
        setError(`refresh failed (${res.status})`);
        return;
      }
      const data = (await res.json()) as { alerts: AlertRow[] };
      setAlerts(data.alerts);
      setError('');
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setError('refresh failed (network)');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const ctl = new AbortController();
    void load(ctl.signal);
    const id = setInterval(() => {
      if (alive) void load();
    }, 15_000);
    return () => {
      alive = false;
      clearInterval(id);
      ctl.abort();
    };
  }, [load]);

  async function ack(id: number) {
    setError('');
    setAckingId(id);
    try {
      const res = await fetch(`/api/alerts/${id}/ack`, { method: 'POST' });
      if (!res.ok) {
        setError(await res.text());
        return; // never claim ack'd on a rejected write
      }
      await load();
    } catch {
      setError('ack failed (network)');
    } finally {
      setAckingId(null);
    }
  }

  return (
    <div className="space-y-3">
      <h1 className="text-sm text-neutral-300">Alerts</h1>

      {error && (
        <div className="rounded border border-red-900 bg-red-950/60 px-3 py-1.5 text-xs text-red-300">{error}</div>
      )}

      {loading ? (
        <div className="space-y-1 pt-1">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="h-8 rounded bg-neutral-900 animate-pulse" />
          ))}
        </div>
      ) : alerts.length === 0 ? (
        <div className="py-16 text-center text-sm text-neutral-500">No alerts yet.</div>
      ) : (
        <div className="space-y-1">
          {alerts.map((a) => (
            <div
              key={a.id}
              className={`flex items-center gap-3 rounded border-l-2 px-2 py-1.5 text-xs ${
                a.acknowledged
                  ? 'border-l-transparent bg-neutral-950 text-neutral-500'
                  : 'border-l-amber-500 bg-neutral-900 text-neutral-200'
              }`}
            >
              <span className="text-sm">{ICON[a.type]}</span>
              <Link href={`/token/${a.tokenCa}`} className="text-sky-400 truncate max-w-[140px] font-mono">
                {a.tokenCa}
              </Link>
              <span className="text-neutral-500 shrink-0">{ageLabel(a.ts, a.ts)}</span>
              <span className="flex-1 truncate">{summarize(a)}</span>
              {!a.acknowledged && (
                <button
                  onClick={() => ack(a.id)}
                  disabled={ackingId === a.id}
                  className="shrink-0 rounded border border-neutral-700 px-2 py-0.5 text-neutral-400 hover:text-neutral-200 disabled:opacity-50"
                >
                  {ackingId === a.id ? '…' : 'ack'}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
