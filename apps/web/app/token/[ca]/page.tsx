import { tokenDetail, tokenTrackedWallets, latestAccumulationCheck, latestPostDumpCheck, evaluateQuality, DEFAULT_QUALITY_CONFIG, getActiveConfig } from '@scanner/core';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import GateChecklist from '@/components/GateChecklist';
import NarrativeForm from '@/components/NarrativeForm';
import CopyCA from '@/components/CopyCA';
import CompletenessPill from '@/components/CompletenessPill';
import AccumPill from '@/components/AccumPill';
import BubblemapsEmbed from '@/components/BubblemapsEmbed';
import TokenChartsLazy from '@/components/charts/TokenChartsLazy';
import QualityChecklist from '@/components/QualityChecklist';
import PostDumpChecklist from '@/components/PostDumpChecklist';
import { usd, ageLabel, freshness } from '@/lib/format';

export const dynamic = 'force-dynamic';

function shortAddr(a: string): string {
  return a.length <= 12 ? a : `${a.slice(0, 5)}…${a.slice(-5)}`;
}

type ConditionKey = 'price' | 'holders' | 'buyers' | 'netBuy' | 'topWallets' | 'liquidity';
interface AccumCondition { met: boolean; strong: boolean; detail: string }

const CONDITION_ORDER: ConditionKey[] = ['price', 'holders', 'buyers', 'netBuy', 'topWallets', 'liquidity'];
const CONDITION_LABELS: Record<ConditionKey, string> = {
  price: 'Price (consolidation/higher lows after dump)',
  holders: 'Holder growth',
  buyers: 'Unique buyers (proxy)',
  netBuy: 'Net buy pressure',
  topWallets: 'Top wallets not dumping',
  liquidity: 'Liquidity stable/increasing',
};
const STATUS_LABEL: Record<string, string> = {
  none: 'No accumulation signal',
  watch: 'Watching (4–5 conditions met, no red flags)',
  accumulation: 'Accumulation detected (all 6 conditions met)',
  high_confidence: 'High-confidence accumulation',
};

function isAccumCondition(x: unknown): x is AccumCondition {
  return !!x && typeof x === 'object'
    && typeof (x as Record<string, unknown>).met === 'boolean'
    && typeof (x as Record<string, unknown>).strong === 'boolean'
    && typeof (x as Record<string, unknown>).detail === 'string';
}

/** Defends against malformed/legacy `conditions` jsonb — a shape mismatch renders a fallback
 *  instead of crashing the page. */
function validConditions(c: unknown): Record<ConditionKey, AccumCondition> | null {
  if (!c || typeof c !== 'object') return null;
  const obj = c as Record<string, unknown>;
  for (const k of CONDITION_ORDER) {
    if (!isAccumCondition(obj[k])) return null;
  }
  return obj as Record<ConditionKey, AccumCondition>;
}

export default async function TokenPage({ params }: { params: Promise<{ ca: string }> }) {
  const { ca } = await params;
  const [row, trackedWallets, accumCheck, postDumpCheck] = await Promise.all([
    tokenDetail(ca), tokenTrackedWallets(ca), latestAccumulationCheck(ca), latestPostDumpCheck(ca),
  ]);
  if (!row) notFound();
  const accumConditions = accumCheck ? validConditions(accumCheck.conditions) : null;
  const subs = (row.subScores ?? {}) as Record<string, number>;
  const completeness = row.completeness as { active: number; total: number; pending?: string[] } | null;

  const qcfg = (await getActiveConfig()).quality ?? DEFAULT_QUALITY_CONFIG;
  const quality = evaluateQuality({
    liquidityUsd: row.liquidityUsd, volume24h: row.volume24h, txns24h: row.txns24h,
    latest: row.wsLatest, prev: row.wsPrev, birdeyeHolders: row.birdeyeHolders,
    // Same-source numerator/denominator (both birdeye token_overview) -- see C2 in
    // the M3.5 review: do NOT fall back to DexScreener's row.buys24h here.
    vBuy24hUsd: row.vBuy24hUsd, buys24h: row.beBuys24h,
  }, qcfg);
  const statsAgeMs = row.wsLatest ? Date.now() - row.wsLatest.ts.getTime() : null;

  return (
    <main className="p-4 pb-10 max-w-3xl space-y-5">
      <Link href="/" className="text-xs text-neutral-500 hover:text-neutral-300">← back</Link>
      <header>
        <div className="flex items-center gap-2">
          {row.imageUrl ? (
            <img
              src={row.imageUrl}
              alt=""
              className="h-8 w-8 rounded-full flex-shrink-0"
              loading="lazy"
              referrerPolicy="no-referrer"
            />
          ) : (
            <div className="h-8 w-8 rounded-full bg-neutral-800 border border-neutral-700 grid place-items-center text-xs text-neutral-400 flex-shrink-0">
              {row.symbol[0] ?? '?'}
            </div>
          )}
          <h1 className="text-lg text-neutral-100">{row.symbol} <span className="text-neutral-500 text-sm">{row.name}</span></h1>
        </div>
        <div className="flex items-center gap-2">
          <p className="text-xs text-neutral-500 break-all">{row.ca}</p>
          <CopyCA ca={row.ca} />
        </div>
        <div className="mt-1 flex gap-3 text-xs text-sky-400">
          <a href={`https://dexscreener.com/solana/${row.ca}`} target="_blank" rel="noreferrer">DEX Screener</a>
          <a href={`https://gmgn.ai/sol/token/${row.ca}`} target="_blank" rel="noreferrer">GMGN</a>
          <a href={`https://solscan.io/token/${row.ca}`} target="_blank" rel="noreferrer">Solscan</a>
          <a href={`https://app.insightx.network/bubblemaps/sol/${row.ca}`} target="_blank" rel="noreferrer">🫧 InsightX</a>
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

      <section className="rounded border border-neutral-800 p-3">
        <h2 className="text-xs uppercase text-neutral-500 mb-2">Quality criteria (GMGN)</h2>
        <QualityChecklist quality={quality} statsAgeMs={statsAgeMs} />
      </section>

      <section className="rounded border border-neutral-800 p-3">
        <h2 className="text-xs uppercase text-neutral-500 mb-2">Post-Dump criteria</h2>
        <PostDumpChecklist check={postDumpCheck} />
      </section>

      <section className="rounded border border-neutral-800 p-3">
        <h2 className="text-xs uppercase text-neutral-500 mb-2">Accumulation (detection rules)</h2>
        {!accumCheck ? (
          <p className="text-xs text-neutral-500">No accumulation check yet (needs holder samples + price history).</p>
        ) : (
          <>
            <div className="flex items-center gap-2 mb-2">
              <AccumPill status={accumCheck.status} />
              <span className="text-xs text-neutral-400">{STATUS_LABEL[accumCheck.status] ?? accumCheck.status}</span>
              <span className="text-xs text-neutral-600">· checked {freshness(accumCheck.ts.toISOString()).label}</span>
            </div>
            {accumConditions ? (
              <ul className="text-xs space-y-1">
                {CONDITION_ORDER.map((k) => {
                  const c = accumConditions[k];
                  const glyph = c.met && c.strong ? '✓✓' : c.met ? '✓' : '·';
                  return (
                    <li key={k} className="flex justify-between gap-3">
                      <span className="flex items-center gap-1.5 flex-shrink-0">
                        <span className={c.met ? 'text-emerald-400' : 'text-neutral-500'}>{glyph}</span>
                        {CONDITION_LABELS[k]}
                      </span>
                      <span className="text-neutral-500 text-right">{c.detail}</span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-xs text-neutral-600">Condition data for this check is malformed — skipping detail.</p>
            )}
            {accumCheck.redFlags.length > 0 && (
              <ul className="mt-2 text-xs space-y-0.5">
                {accumCheck.redFlags.map((f, i) => (
                  <li key={i} className="text-red-400">🚩 {f}</li>
                ))}
              </ul>
            )}
            <p className="mt-2 text-xs text-neutral-600">
              buyers = buys rising + holders rising (proxy — unique buyers not available keyless) · &apos;insufficient data&apos; means the window lacks samples, never a guess.
            </p>
          </>
        )}
      </section>

      <section className="rounded border border-neutral-800 p-3">
        <TokenChartsLazy ca={row.ca} accumStatus={accumCheck?.status ?? null} />
      </section>

      <BubblemapsEmbed ca={row.ca} />

      <section className="rounded border border-neutral-800 p-3">
        <h2 className="text-xs uppercase text-neutral-500 mb-2">Narrative (stage 2 — manual)</h2>
        <NarrativeForm ca={row.ca} initialNote={row.narrativeNote} initialScore={row.narrativeScore} initialWatchlist={row.watchlist} />
      </section>

      <section className="rounded border border-neutral-800 p-3">
        <h2 className="text-xs uppercase text-neutral-500 mb-2">Smart money</h2>
        {trackedWallets.length === 0 ? (
          <p className="text-xs text-neutral-600">No tracked-wallet activity.</p>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-[11px] uppercase text-neutral-500 border-b border-neutral-800">
                <th className="py-1 font-normal">Wallet</th>
                <th className="py-1 font-normal">Net bought</th>
                <th className="py-1 font-normal">Last activity</th>
              </tr>
            </thead>
            <tbody>
              {trackedWallets.map((w) => (
                <tr key={w.wallet} className="border-b border-neutral-900">
                  <td className="py-1.5">
                    <Link href="/wallets" className="text-sky-400" title={w.wallet}>
                      {w.label || shortAddr(w.wallet)}
                    </Link>
                  </td>
                  <td
                    className={`py-1.5 ${
                      w.netSol > 0 ? 'text-emerald-400' : w.netSol < 0 ? 'text-red-400' : 'text-neutral-400'
                    }`}
                  >
                    {w.netSol.toFixed(3)}
                  </td>
                  <td className="py-1.5 text-neutral-500">{ageLabel(w.lastTs.toISOString(), w.lastTs.toISOString())} ago</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className="mt-3 text-xs text-neutral-600">Charts (holder/score/divergence) arrive in M3.</p>
      </section>
    </main>
  );
}
