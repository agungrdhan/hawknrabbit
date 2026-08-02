import type { GmgnStatsRow } from '../repo/walletStats.js';
import type { QualityConfig } from './config.js';

export type CriterionKey = 'top10' | 'bundler' | 'phishing' | 'insiders' | 'holders'
  | 'freshWallets' | 'bundledWallets' | 'liquidity' | 'volume' | 'txns';
export type CriterionStatus = 'met' | 'violated' | 'unchecked';

export interface QualityInput {
  liquidityUsd: number | null; volume24h: number | null; txns24h: number | null;
  latest: GmgnStatsRow | null; prev: GmgnStatsRow | null;
  birdeyeHolders: number | null;           // holder_samples fallback for the holders criterion
  vBuy24hUsd: number | null; buys24h: number | null; // avg-buy display inputs
}

export interface QualityResult {
  verdict: 'pass' | 'fail' | 'unchecked';
  criteria: Record<CriterionKey, { status: CriterionStatus; detail: string }>;
  redFlags: { freshRatio: boolean; bundledRatio: boolean };
  avgBuyUsd: number | null;
}

function marketCriterion(value: number | null, min: number, label: string) {
  if (value == null) return { status: 'violated' as const, detail: `${label}: no snapshot data` };
  return value > min
    ? { status: 'met' as const, detail: `${label} ${value.toLocaleString()} > ${min.toLocaleString()}` }
    : { status: 'violated' as const, detail: `${label} ${value.toLocaleString()} ≤ ${min.toLocaleString()}` };
}
/** Trims float noise (e.g. 9.000000000000002) out of a detail string without affecting
 * the underlying comparison, which still runs on the untouched `value` (M10). */
function fmtPct(value: number): number {
  return Number(value.toFixed(1));
}
function maxPctCriterion(value: number | null | undefined, max: number, label: string) {
  if (value == null) return { status: 'unchecked' as const, detail: `${label}: no gmgn data` };
  return value < max
    ? { status: 'met' as const, detail: `${label} ${fmtPct(value)}% < ${max}%` }
    : { status: 'violated' as const, detail: `${label} ${fmtPct(value)}% ≥ ${max}%` };
}
function trendCriterion(latest: number | null | undefined, prev: number | null | undefined, hasPrevRow: boolean, min: number, label: string) {
  if (latest == null) return { status: 'unchecked' as const, detail: `${label}: no gmgn data` };
  if (latest <= min) return { status: 'violated' as const, detail: `${label} ${latest} ≤ ${min}` };
  if (!hasPrevRow || prev == null) return { status: 'unchecked' as const, detail: `${label} ${latest} > ${min}, trend needs a second fetch` };
  return latest > prev
    ? { status: 'met' as const, detail: `${label} ${latest} > ${min}, rising (${prev} → ${latest})` }
    : { status: 'violated' as const, detail: `${label} ${latest} not increasing (${prev} → ${latest})` };
}

export function evaluateQuality(input: QualityInput, cfg: QualityConfig): QualityResult {
  const L = input.latest;
  const effHolders = L?.holders ?? input.birdeyeHolders;
  const criteria: QualityResult['criteria'] = {
    liquidity: marketCriterion(input.liquidityUsd, cfg.minLiquidityUsd, 'liq $'),
    volume: marketCriterion(input.volume24h, cfg.minVolume24h, 'vol24h $'),
    txns: marketCriterion(input.txns24h, cfg.minTxns24h, 'txns24h'),
    top10: maxPctCriterion(L?.topHoldersPct, cfg.top10Pct, 'top10'),
    bundler: maxPctCriterion(L?.bundlerPct, cfg.bundlerPct, 'bundler'),
    phishing: maxPctCriterion(L?.phishingPct, cfg.phishingPct, 'phishing'),
    insiders: maxPctCriterion(L?.insidersPct, cfg.insidersPct, 'insiders'),
    holders: effHolders == null
      ? { status: 'unchecked', detail: 'holders: no gmgn or birdeye data' }
      : effHolders > cfg.minHolders
        ? { status: 'met', detail: `holders ${effHolders} > ${cfg.minHolders}` }
        : { status: 'violated', detail: `holders ${effHolders} ≤ ${cfg.minHolders}` },
    freshWallets: trendCriterion(L?.freshWallets, input.prev?.freshWallets, input.prev != null, cfg.minFreshWallets, 'fresh'),
    bundledWallets: trendCriterion(L?.bundledWallets, input.prev?.bundledWallets, input.prev != null, cfg.minBundledWallets, 'bundled'),
  };
  const statuses = Object.values(criteria).map((c) => c.status);
  const verdict = statuses.includes('violated') ? 'fail'
    : statuses.every((s) => s === 'met') ? 'pass' : 'unchecked';
  const ratio = (count: number | null | undefined) =>
    count != null && effHolders != null && effHolders > 0 && (count / effHolders) * 100 > cfg.ratioFlagPct;
  const avgBuyUsd = input.vBuy24hUsd != null && input.buys24h != null && input.buys24h > 0
    ? input.vBuy24hUsd / input.buys24h : null;
  return {
    verdict, criteria,
    redFlags: { freshRatio: ratio(L?.freshWallets), bundledRatio: ratio(L?.bundledWallets) },
    avgBuyUsd,
  };
}
