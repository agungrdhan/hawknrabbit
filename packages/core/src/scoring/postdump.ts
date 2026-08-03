import type { GmgnStatsRow } from '../repo/walletStats.js';
import type { PostDumpConfig } from './config.js';
import type { PostDumpSeriesData } from '../queries/postdump.js';
import { hasHigherLows, maStructureShare } from './priceStructure.js';

export type PostDumpKey = 'ath' | 'drawdown' | 'top10' | 'dev' | 'insiders' | 'snipers' | 'holders'
  | 'rug' | 'phishing' | 'bundler' | 'fees' | 'liquidity' | 'volume2d' | 'higherLow' | 'maStructure';
export type PostDumpCriterionStatus = 'met' | 'violated' | 'unchecked';

export interface PostDumpInput {
  series: PostDumpSeriesData;
  latest: GmgnStatsRow | null;             // newest wallet_stats
  birdeyeHolders: number | null;
  liquidityUsd: number | null;             // latest snapshot
}

export interface PostDumpResult {
  verdict: 'pass' | 'fail' | 'unchecked';
  criteria: Record<PostDumpKey, { status: PostDumpCriterionStatus; detail: string }>;
  athRef: { source: 'gmgn' | 'observed'; mcap: number } | null;
}

// ---------------------------------------------------------------------------
// Local three-way helpers, deliberately NOT shared with quality.ts's file-private
// helpers of the same shape (maxPctCriterion, marketCriterion, etc.) -- the two
// engines are intentionally decoupled per the M4 plan so either can evolve its
// thresholds/semantics independently. Any drift between the two is by design,
// not an oversight.
// ---------------------------------------------------------------------------

/** Trims float noise (e.g. 9.000000000000002) out of a detail string without affecting
 *  the underlying comparison, which still runs on the untouched `value`. */
function fmtPct(value: number): number {
  return Number(value.toFixed(1));
}

/** Strict "below max" percent criterion sourced from gmgn stats -- null -> unchecked
 *  (history-lenient: no gmgn data doesn't fail the token, it just can't be judged). */
function maxPctCriterion(value: number | null | undefined, max: number, label: string) {
  if (value == null) return { status: 'unchecked' as const, detail: `${label}: no gmgn data` };
  return value < max
    ? { status: 'met' as const, detail: `${label} ${fmtPct(value)}% < ${max}%` }
    : { status: 'violated' as const, detail: `${label} ${fmtPct(value)}% ≥ ${max}%` };
}

/** Inclusive "at or below max" percent criterion -- exact-zero thresholds (dev/insiders)
 *  need <= rather than the strict < above, or a 0-value would never register as met. */
function maxOrEqualPctCriterion(value: number | null | undefined, max: number, label: string) {
  if (value == null) return { status: 'unchecked' as const, detail: `${label}: no gmgn data` };
  return value <= max
    ? { status: 'met' as const, detail: `${label} ${fmtPct(value)}% ≤ ${max}%` }
    : { status: 'violated' as const, detail: `${label} ${fmtPct(value)}% > ${max}%` };
}

/** Strict "above min" criterion sourced from gmgn stats -- null -> unchecked. */
function minGmgnCriterion(value: number | null | undefined, min: number, label: string) {
  if (value == null) return { status: 'unchecked' as const, detail: `${label}: no gmgn data` };
  return value > min
    ? { status: 'met' as const, detail: `${label} ${value.toLocaleString()} > ${min.toLocaleString()}` }
    : { status: 'violated' as const, detail: `${label} ${value.toLocaleString()} ≤ ${min.toLocaleString()}` };
}

/** Strict "above min" criterion sourced from a live market snapshot -- null -> violated
 *  (market-strict: with no snapshot we can't confirm the market condition holds at all). */
function minMarketCriterion(value: number | null, min: number, label: string) {
  if (value == null) return { status: 'violated' as const, detail: `${label}: no snapshot data` };
  return value > min
    ? { status: 'met' as const, detail: `${label} ${value.toLocaleString()} > ${min.toLocaleString()}` }
    : { status: 'violated' as const, detail: `${label} ${value.toLocaleString()} ≤ ${min.toLocaleString()}` };
}

export function evaluatePostDump(input: PostDumpInput, cfg: PostDumpConfig): PostDumpResult {
  const L = input.latest;
  const s: PostDumpSeriesData = input.series;

  const athRef: PostDumpResult['athRef'] =
    L?.athMcap != null ? { source: 'gmgn', mcap: L.athMcap }
    : s.observedAthMcap != null ? { source: 'observed', mcap: s.observedAthMcap }
    : null;

  const ath = athRef == null
    ? { status: 'unchecked' as const, detail: 'ath: no gmgn or observed ath data' }
    : athRef.mcap > cfg.minAthMcap
      ? { status: 'met' as const, detail: `ath (${athRef.source}) ${athRef.mcap.toLocaleString()} > ${cfg.minAthMcap.toLocaleString()}` }
      : { status: 'violated' as const, detail: `ath (${athRef.source}) ${athRef.mcap.toLocaleString()} ≤ ${cfg.minAthMcap.toLocaleString()}` };

  const drawdown = (() => {
    if (athRef == null || s.currentMcap == null) {
      return { status: 'unchecked' as const, detail: 'drawdown: missing ath or current mcap' };
    }
    const dd = (1 - s.currentMcap / athRef.mcap) * 100;
    const ddFmt = fmtPct(dd);
    return dd >= cfg.drawdownMinPct && dd <= cfg.drawdownMaxPct
      ? { status: 'met' as const, detail: `drawdown ${ddFmt}% within [${cfg.drawdownMinPct}, ${cfg.drawdownMaxPct}]% (ath ${athRef.source})` }
      : { status: 'violated' as const, detail: `drawdown ${ddFmt}% outside [${cfg.drawdownMinPct}, ${cfg.drawdownMaxPct}]% (ath ${athRef.source})` };
  })();

  const effHolders = L?.holders ?? input.birdeyeHolders;
  const holders = effHolders == null
    ? { status: 'unchecked' as const, detail: 'holders: no gmgn or birdeye data' }
    : effHolders > cfg.minHolders
      ? { status: 'met' as const, detail: `holders ${effHolders} > ${cfg.minHolders}` }
      : { status: 'violated' as const, detail: `holders ${effHolders} ≤ ${cfg.minHolders}` };

  const volume2d = (() => {
    if (s.vol24Now == null) return { status: 'violated' as const, detail: 'volume2d: no current volume snapshot' };
    if (s.vol24Prev == null) return { status: 'unchecked' as const, detail: 'volume2d: no prior-day volume snapshot' };
    const sum = s.vol24Now + s.vol24Prev;
    return sum > cfg.minVolume2dUsd
      ? { status: 'met' as const, detail: `volume2d ${sum.toLocaleString()} > ${cfg.minVolume2dUsd.toLocaleString()}` }
      : { status: 'violated' as const, detail: `volume2d ${sum.toLocaleString()} ≤ ${cfg.minVolume2dUsd.toLocaleString()}` };
  })();

  const higherLow = (() => {
    if (s.hourlyPrices.length < cfg.minPricePoints) {
      return { status: 'unchecked' as const, detail: `higherLow: only ${s.hourlyPrices.length} price points < ${cfg.minPricePoints}` };
    }
    const windowPrices = s.hourlyPrices.slice(-Math.min(cfg.windowH, s.hourlyPrices.length));
    return hasHigherLows(windowPrices)
      ? { status: 'met' as const, detail: `higherLow: rising local minima over last ${windowPrices.length}h` }
      : { status: 'violated' as const, detail: `higherLow: no rising local-minima structure over last ${windowPrices.length}h` };
  })();

  const maStructure = (() => {
    if (s.hourlyPrices.length < cfg.minPricePoints) {
      return { status: 'unchecked' as const, detail: `maStructure: only ${s.hourlyPrices.length} price points < ${cfg.minPricePoints}` };
    }
    const share = maStructureShare(s.hourlyPrices, cfg.windowH, cfg.maShortH, cfg.maLongH);
    if (share == null) return { status: 'unchecked' as const, detail: 'maStructure: not enough evaluable closes' };
    const shareFmt = fmtPct(share);
    return share >= cfg.maSharePct
      ? { status: 'met' as const, detail: `maStructure ${shareFmt}% ≥ ${cfg.maSharePct}%` }
      : { status: 'violated' as const, detail: `maStructure ${shareFmt}% < ${cfg.maSharePct}%` };
  })();

  const criteria: PostDumpResult['criteria'] = {
    ath, drawdown,
    top10: maxPctCriterion(L?.topHoldersPct, cfg.top10Pct, 'top10'),
    dev: maxOrEqualPctCriterion(L?.devPct, cfg.devPct, 'dev'),
    insiders: maxOrEqualPctCriterion(L?.insidersPct, cfg.insidersPct, 'insiders'),
    snipers: maxPctCriterion(L?.snipersPct, cfg.snipersPct, 'snipers'),
    holders,
    rug: maxPctCriterion(L?.rugPct, cfg.rugPct, 'rug'),
    phishing: maxPctCriterion(L?.phishingPct, cfg.phishingPct, 'phishing'),
    bundler: maxPctCriterion(L?.bundlerPct, cfg.bundlerPct, 'bundler'),
    fees: minGmgnCriterion(L?.totalFeesSol, cfg.minTotalFeesSol, 'fees'),
    liquidity: minMarketCriterion(input.liquidityUsd, cfg.minLiquidityUsd, 'liq $'),
    volume2d,
    higherLow,
    maStructure,
  };

  const statuses = Object.values(criteria).map((c) => c.status);
  const verdict = statuses.includes('violated') ? 'fail'
    : statuses.every((v) => v === 'met') ? 'pass' : 'unchecked';

  return { verdict, criteria, athRef };
}
