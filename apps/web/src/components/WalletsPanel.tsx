'use client';
import { Fragment, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ageLabel } from '@/lib/format';

interface WalletRow {
  address: string;
  label: string;
  source: string;
  tags: string[];
  active: boolean;
  lastProcessedSig: string | null;
  createdAt: string;
}

interface WalletEventRow {
  id: number;
  wallet: string;
  tokenCa: string;
  ts: string;
  side: string;
  solAmount: number;
  tokenAmount: number;
  txSig: string;
}

interface WalletStatsResp {
  stats: { tokenCa: string; realizedSol: number; buys: number; sells: number }[];
  winRate: number | null;
  realizedTotal: number;
}

interface HarvestCandidate {
  address: string;
  firstBuyTs: string;
  realizedSol: number;
}

function shortAddr(a: string): string {
  return a.length <= 12 ? a : `${a.slice(0, 5)}…${a.slice(-5)}`;
}

function solClass(n: number): string {
  return n > 0 ? 'text-emerald-400' : n < 0 ? 'text-red-400' : 'text-neutral-400';
}

export default function WalletsPanel() {
  const [wallets, setWallets] = useState<WalletRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState('');

  const [address, setAddress] = useState('');
  const [label, setLabel] = useState('');
  const [tags, setTags] = useState('');
  const [addError, setAddError] = useState('');
  const [adding, setAdding] = useState(false);

  const [expanded, setExpanded] = useState<string | null>(null);
  const [events, setEvents] = useState<WalletEventRow[]>([]);
  const [stats, setStats] = useState<WalletStatsResp | null>(null);
  const [eventsError, setEventsError] = useState('');
  const [eventsLoading, setEventsLoading] = useState(false);

  const [harvestCa, setHarvestCa] = useState('');
  const [harvestedCa, setHarvestedCa] = useState('');
  const [harvestError, setHarvestError] = useState('');
  const [harvestAmber, setHarvestAmber] = useState(false);
  const [harvesting, setHarvesting] = useState(false);
  const [candidates, setCandidates] = useState<HarvestCandidate[]>([]);
  const [harvestEmpty, setHarvestEmpty] = useState(false);

  const loadWallets = useCallback(async () => {
    try {
      const res = await fetch('/api/wallets', { cache: 'no-store' });
      if (!res.ok) {
        setListError(`load failed (${res.status})`);
        return;
      }
      const data = (await res.json()) as { wallets: WalletRow[] };
      setWallets(data.wallets);
      setListError('');
    } catch {
      setListError('load failed (network)');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadWallets();
  }, [loadWallets]);

  async function addWallet(e: React.FormEvent) {
    e.preventDefault();
    setAddError('');
    const addr = address.trim();
    if (!addr) {
      setAddError('address is required');
      return;
    }
    setAdding(true);
    try {
      const body: Record<string, unknown> = { address: addr };
      const trimmedLabel = label.trim();
      if (trimmedLabel) body.label = trimmedLabel;
      const tagList = tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      if (tagList.length) body.tags = tagList;

      const res = await fetch('/api/wallets', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        setAddError(await res.text());
        return; // never claim success on a rejected write
      }
      setAddress('');
      setLabel('');
      setTags('');
      await loadWallets();
    } catch {
      setAddError('add failed (network)');
    } finally {
      setAdding(false);
    }
  }

  async function toggleActive(w: WalletRow) {
    setListError('');
    try {
      const res = await fetch(`/api/wallets/${w.address}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ active: !w.active }),
      });
      if (!res.ok) {
        setListError(await res.text());
        return;
      }
      await loadWallets();
    } catch {
      setListError('update failed (network)');
    }
  }

  async function removeWallet(addr: string) {
    if (!window.confirm(`Delete wallet ${addr}? This also removes its event history.`)) return;
    setListError('');
    try {
      const res = await fetch(`/api/wallets/${addr}`, { method: 'DELETE' });
      if (!res.ok) {
        setListError(await res.text());
        return;
      }
      if (expanded === addr) setExpanded(null);
      await loadWallets();
    } catch {
      setListError('delete failed (network)');
    }
  }

  async function toggleExpand(addr: string) {
    if (expanded === addr) {
      setExpanded(null);
      return;
    }
    setExpanded(addr);
    setEventsError('');
    setEventsLoading(true);
    setEvents([]);
    setStats(null);
    try {
      const res = await fetch(`/api/wallets/${addr}/events`, { cache: 'no-store' });
      if (!res.ok) {
        setEventsError(`load failed (${res.status})`);
        return;
      }
      const data = (await res.json()) as { events: WalletEventRow[]; stats: WalletStatsResp };
      setEvents(data.events);
      setStats(data.stats);
    } catch {
      setEventsError('load failed (network)');
    } finally {
      setEventsLoading(false);
    }
  }

  async function runHarvest(e: React.FormEvent) {
    e.preventDefault();
    setHarvestError('');
    setHarvestAmber(false);
    setHarvestEmpty(false);
    setCandidates([]);
    const ca = harvestCa.trim();
    if (!ca) {
      setHarvestError('contract address is required');
      return;
    }
    setHarvesting(true);
    try {
      const res = await fetch('/api/harvest', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ca }),
      });
      if (res.status === 503) {
        setHarvestAmber(true);
        setHarvestError(await res.text());
        return;
      }
      if (!res.ok) {
        setHarvestError(await res.text());
        return;
      }
      const data = (await res.json()) as { candidates: HarvestCandidate[] };
      setCandidates(data.candidates);
      setHarvestedCa(ca);
      setHarvestEmpty(data.candidates.length === 0);
    } catch {
      setHarvestError('harvest failed (network)');
    } finally {
      setHarvesting(false);
    }
  }

  async function addCandidate(c: HarvestCandidate) {
    setHarvestError('');
    try {
      const res = await fetch('/api/wallets', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          address: c.address,
          source: 'harvest',
          label: `harvest ${shortAddr(harvestedCa)}`,
        }),
      });
      if (!res.ok) {
        setHarvestError(await res.text());
        return;
      }
      setCandidates((cs) => cs.filter((x) => x.address !== c.address));
      await loadWallets();
    } catch {
      setHarvestError('add failed (network)');
    }
  }

  return (
    <div className="space-y-5">
      <h1 className="text-sm text-neutral-300">Wallets</h1>

      <form onSubmit={addWallet} className="flex flex-wrap items-end gap-2 rounded border border-neutral-800 p-3 text-xs">
        <label className="flex flex-col gap-1">
          <span className="text-neutral-500">Address *</span>
          <input
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="Solana wallet address"
            className="w-64 bg-neutral-900 border border-neutral-700 rounded px-2 py-1"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-neutral-500">Label</span>
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="optional"
            className="w-40 bg-neutral-900 border border-neutral-700 rounded px-2 py-1"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-neutral-500">Tags (comma-separated)</span>
          <input
            value={tags}
            onChange={(e) => setTags(e.target.value)}
            placeholder="whale, sniper"
            className="w-48 bg-neutral-900 border border-neutral-700 rounded px-2 py-1"
          />
        </label>
        <button
          type="submit"
          disabled={adding}
          className="rounded bg-neutral-200 text-neutral-900 px-3 py-1 disabled:opacity-50"
        >
          {adding ? 'adding…' : 'Add wallet'}
        </button>
        {addError && <span className="text-red-400">{addError}</span>}
      </form>

      {listError && (
        <div className="rounded border border-red-900 bg-red-950/60 px-3 py-1.5 text-xs text-red-300">{listError}</div>
      )}

      {loading ? (
        <div className="space-y-1 pt-1">
          {Array.from({ length: 5 }, (_, i) => (
            <div key={i} className="h-8 rounded bg-neutral-900 animate-pulse" />
          ))}
        </div>
      ) : wallets.length === 0 ? (
        <div className="py-8 text-center text-sm text-neutral-500">No tracked wallets yet.</div>
      ) : (
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-[11px] uppercase text-neutral-500 border-b border-neutral-800">
              <th className="py-1 font-normal">Address</th>
              <th className="py-1 font-normal">Label</th>
              <th className="py-1 font-normal">Tags</th>
              <th className="py-1 font-normal">Source</th>
              <th className="py-1 font-normal">Active</th>
              <th className="py-1 font-normal"></th>
            </tr>
          </thead>
          <tbody>
            {wallets.map((w) => (
              <Fragment key={w.address}>
                <tr
                  onClick={() => toggleExpand(w.address)}
                  className="border-b border-neutral-900 hover:bg-neutral-900 cursor-pointer"
                >
                  <td className="py-1.5 font-mono text-neutral-300" title={w.address}>
                    {shortAddr(w.address)}
                  </td>
                  <td className="py-1.5 text-neutral-300">{w.label || <span className="text-neutral-600">—</span>}</td>
                  <td className="py-1.5">
                    {w.tags.length
                      ? w.tags.map((t) => (
                          <span
                            key={t}
                            className="mr-1 rounded border border-neutral-700 px-1 text-[10px] text-neutral-400"
                          >
                            {t}
                          </span>
                        ))
                      : <span className="text-neutral-600">—</span>}
                  </td>
                  <td className="py-1.5">
                    <span
                      className={`rounded border px-1 text-[10px] ${
                        w.source === 'harvest'
                          ? 'border-sky-800 text-sky-400'
                          : 'border-neutral-700 text-neutral-400'
                      }`}
                    >
                      {w.source}
                    </span>
                  </td>
                  <td className="py-1.5">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void toggleActive(w);
                      }}
                      className={`rounded border px-1.5 py-0.5 text-[10px] ${
                        w.active
                          ? 'border-emerald-800 text-emerald-400'
                          : 'border-neutral-700 text-neutral-500'
                      }`}
                    >
                      {w.active ? 'active' : 'inactive'}
                    </button>
                  </td>
                  <td className="py-1.5 text-right">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        void removeWallet(w.address);
                      }}
                      className="rounded border border-red-900 px-1.5 py-0.5 text-[10px] text-red-400 hover:bg-red-950/60"
                    >
                      delete
                    </button>
                  </td>
                </tr>
                {expanded === w.address && (
                  <tr className="border-b border-neutral-900 bg-neutral-950/60">
                    <td colSpan={6} className="p-3">
                      {eventsLoading ? (
                        <p className="text-neutral-500">loading events…</p>
                      ) : eventsError ? (
                        <p className="text-red-400">{eventsError}</p>
                      ) : (
                        <div className="space-y-2">
                          <p className="text-neutral-400">
                            Realized (30d):{' '}
                            <span className={solClass(stats?.realizedTotal ?? 0)}>
                              {(stats?.realizedTotal ?? 0).toFixed(3)} SOL
                            </span>{' '}
                            · Win rate (30d):{' '}
                            {stats?.winRate == null ? '—' : `${(stats.winRate * 100).toFixed(0)}%`}
                          </p>
                          {events.length === 0 ? (
                            <p className="text-neutral-600">No recent events.</p>
                          ) : (
                            <table className="w-full text-[11px]">
                              <thead>
                                <tr className="text-left uppercase text-neutral-600">
                                  <th className="font-normal py-0.5">When</th>
                                  <th className="font-normal py-0.5">Side</th>
                                  <th className="font-normal py-0.5">Token</th>
                                  <th className="font-normal py-0.5">SOL</th>
                                </tr>
                              </thead>
                              <tbody>
                                {events.map((ev) => (
                                  <tr key={ev.id} className="border-t border-neutral-900">
                                    <td className="py-0.5 text-neutral-500">{ageLabel(ev.ts, ev.ts)}</td>
                                    <td
                                      className={`py-0.5 ${
                                        ev.side === 'buy' ? 'text-emerald-400' : 'text-red-400'
                                      }`}
                                    >
                                      {ev.side}
                                    </td>
                                    <td className="py-0.5 font-mono">
                                      <Link href={`/token/${ev.tokenCa}`} className="text-sky-400" onClick={(e) => e.stopPropagation()}>
                                        {shortAddr(ev.tokenCa)}
                                      </Link>
                                    </td>
                                    <td className="py-0.5">{ev.solAmount.toFixed(3)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}

      <div className="rounded border border-neutral-800 p-3 space-y-3">
        <h2 className="text-xs uppercase text-neutral-500">Harvest recent traders</h2>
        <form onSubmit={runHarvest} className="flex items-center gap-2 text-xs">
          <input
            value={harvestCa}
            onChange={(e) => setHarvestCa(e.target.value)}
            placeholder="Token contract address"
            className="w-72 bg-neutral-900 border border-neutral-700 rounded px-2 py-1"
          />
          <button
            type="submit"
            disabled={harvesting}
            className="rounded bg-neutral-200 text-neutral-900 px-3 py-1 disabled:opacity-50"
          >
            {harvesting ? 'harvesting…' : 'Harvest'}
          </button>
        </form>

        {harvestAmber && (
          <p className="text-xs text-amber-400">{harvestError}</p>
        )}
        {!harvestAmber && harvestError && <p className="text-xs text-red-400">{harvestError}</p>}
        {harvestEmpty && !harvestError && (
          <p className="text-xs text-neutral-500">
            No un-tracked candidates in the recent window (or the Helius lookup returned nothing).
          </p>
        )}

        {candidates.length > 0 && (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[11px] uppercase text-neutral-500 border-b border-neutral-800">
                <th className="py-1 font-normal">Address</th>
                <th className="py-1 font-normal">First buy (window)</th>
                <th className="py-1 font-normal">Realized</th>
                <th className="py-1 font-normal"></th>
              </tr>
            </thead>
            <tbody>
              {candidates.map((c) => (
                <tr key={c.address} className="border-b border-neutral-900">
                  <td className="py-1.5 font-mono text-neutral-300" title={c.address}>
                    {shortAddr(c.address)}
                  </td>
                  <td className="py-1.5 text-neutral-500">{ageLabel(c.firstBuyTs, c.firstBuyTs)} ago</td>
                  <td className={`py-1.5 ${solClass(c.realizedSol)}`}>{c.realizedSol.toFixed(3)} SOL</td>
                  <td className="py-1.5 text-right">
                    <button
                      onClick={() => addCandidate(c)}
                      className="rounded border border-neutral-700 px-2 py-0.5 text-neutral-300 hover:bg-neutral-900"
                    >
                      add
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
