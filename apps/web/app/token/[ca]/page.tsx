import { tokenDetail } from '@scanner/core';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import GateChecklist from '@/components/GateChecklist';
import NarrativeForm from '@/components/NarrativeForm';
import CopyCA from '@/components/CopyCA';
import CompletenessPill from '@/components/CompletenessPill';
import BubblemapsEmbed from '@/components/BubblemapsEmbed';
import { usd } from '@/lib/format';

export const dynamic = 'force-dynamic';

export default async function TokenPage({ params }: { params: Promise<{ ca: string }> }) {
  const { ca } = await params;
  const row = await tokenDetail(ca);
  if (!row) notFound();
  const subs = (row.subScores ?? {}) as Record<string, number>;
  const completeness = row.completeness as { active: number; total: number; pending?: string[] } | null;

  return (
    <main className="p-4 pb-10 max-w-3xl space-y-5">
      <Link href="/" className="text-xs text-neutral-500 hover:text-neutral-300">← back</Link>
      <header>
        <h1 className="text-lg text-neutral-100">{row.symbol} <span className="text-neutral-500 text-sm">{row.name}</span></h1>
        <div className="flex items-center gap-2">
          <p className="text-xs text-neutral-500 break-all">{row.ca}</p>
          <CopyCA ca={row.ca} />
        </div>
        <div className="mt-1 flex gap-3 text-xs text-sky-400">
          <a href={`https://dexscreener.com/solana/${row.ca}`} target="_blank" rel="noreferrer">DEX Screener</a>
          <a href={`https://gmgn.ai/sol/token/${row.ca}`} target="_blank" rel="noreferrer">GMGN</a>
          <a href={`https://solscan.io/token/${row.ca}`} target="_blank" rel="noreferrer">Solscan</a>
        </div>
      </header>

      <section className="grid grid-cols-2 gap-4">
        <div className="rounded border border-neutral-800 p-3">
          <h2 className="text-xs uppercase text-neutral-500 mb-2">Conviction</h2>
          <p className="text-3xl text-neutral-100">{row.conviction != null ? row.conviction.toFixed(0) : '—'}</p>
          {row.momentum6h != null && (
            <p className={`text-xs ${row.momentum6h > 0 ? 'text-emerald-400' : row.momentum6h < 0 ? 'text-red-400' : 'text-neutral-500'}`}>
              {row.momentum6h > 0 ? '+' : ''}{row.momentum6h.toFixed(0)} in 6h
            </p>
          )}
          <div className="mt-1 flex items-center gap-1.5">
            <CompletenessPill c={completeness} />
            {completeness && <p className="text-xs text-neutral-500">{completeness.active}/{completeness.total} sub-scores active{completeness.pending?.length ? ` · pending: ${completeness.pending.join(', ')}` : ''}</p>}
          </div>
          <ul className="mt-2 text-xs space-y-0.5">
            {Object.entries(subs).map(([k, v]) => <li key={k} className="flex justify-between"><span className="text-neutral-400">{k}</span><span>{Number(v).toFixed(0)}</span></li>)}
          </ul>
        </div>
        <div className="rounded border border-neutral-800 p-3">
          <h2 className="text-xs uppercase text-neutral-500 mb-2">Market</h2>
          <ul className="text-xs space-y-0.5">
            <li className="flex justify-between"><span className="text-neutral-400">Price</span><span>{row.priceUsd != null ? `$${row.priceUsd}` : '—'}</span></li>
            <li className="flex justify-between"><span className="text-neutral-400">MCap</span><span>{usd(row.mcap)}</span></li>
            <li className="flex justify-between"><span className="text-neutral-400">Liquidity</span><span>{usd(row.liquidityUsd)}</span></li>
            <li className="flex justify-between"><span className="text-neutral-400">24h Vol</span><span>{usd(row.volume24h)}</span></li>
          </ul>
        </div>
      </section>

      <section className="rounded border border-neutral-800 p-3">
        <h2 className="text-xs uppercase text-neutral-500 mb-2">Safety gates (stage 4)</h2>
        <GateChecklist gates={row.gates as Record<string, string> | null} top10={row.top10HolderPct} />
        {row.failReasons.length > 0 && <p className="mt-2 text-xs text-red-400">Failed: {row.failReasons.join('; ')}</p>}
      </section>

      <BubblemapsEmbed ca={row.ca} />

      <section className="rounded border border-neutral-800 p-3">
        <h2 className="text-xs uppercase text-neutral-500 mb-2">Narrative (stage 2 — manual)</h2>
        <NarrativeForm ca={row.ca} initialNote={row.narrativeNote} initialScore={row.narrativeScore} initialWatchlist={row.watchlist} />
      </section>

      <section className="rounded border border-neutral-800 p-3 text-xs text-neutral-600">
        <h2 className="text-xs uppercase text-neutral-500 mb-1">Smart money & history</h2>
        Charts (holder/score/divergence) arrive in M3; smart-money holders in M2.
      </section>
    </main>
  );
}
