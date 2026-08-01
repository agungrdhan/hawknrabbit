import type { AccumulationConfig } from './config.js';

// ---------------------------------------------------------------------------
// Input / output contracts (design §2, plan Task 4)
// ---------------------------------------------------------------------------

export interface AccumSeriesPoint {
  ts: Date;
  price: number | null;
  liquidity: number | null;
  volume: number | null;
  buys: number | null;
  sells: number | null;
}

/** CONTRACT: the caller MUST pre-window every series to cfg.windowH before calling
 *  `detectAccumulation` -- this module trusts its input and does no windowing of its own.
 *  `cfg.windowH` is stored/reported metadata only, never enforced here. (Task 5's
 *  `accumulationSeries` query is the one responsible for producing an already-windowed
 *  `AccumInput`.) */
export interface AccumInput {
  /** Ascending ts, spanning cfg.windowH. */
  points: AccumSeriesPoint[];
  /** Ascending ts. */
  holders: { ts: Date; holders: number }[];
  /** Ascending ts (from safety_checks history). */
  top10Pct: { ts: Date; pct: number }[];
  /** Smart-money / tracked-wallet aggregates for this token, or null when nothing is tracked.
   *  NOTE (user-ratified): `topWalletSells` is collected for v2 red-flag use; v1 detects
   *  top-wallet dumping via top10Pct only -- this field is part of the input contract but is
   *  not consumed by any condition or red flag below. See task report. */
  tracked: { netInflowSol: number; buyClips: number; topWalletSells: number } | null;
}

export interface AccumCondition {
  met: boolean;
  strong: boolean;
  detail: string;
}

export interface AccumulationResult {
  status: 'none' | 'watch' | 'accumulation' | 'high_confidence';
  conditions: {
    price: AccumCondition;
    holders: AccumCondition;
    buyers: AccumCondition;
    netBuy: AccumCondition;
    topWallets: AccumCondition;
    liquidity: AccumCondition;
  };
  redFlags: string[];
  metCount: number;
}

// ---------------------------------------------------------------------------
// Pure math helpers -- each individually exported + unit tested.
// ---------------------------------------------------------------------------

/** Percent change from `from` to `to`. from===0: 0->0 is 0%, 0->nonzero is +/-Infinity
 *  (documented edge case; never occurs for the domains these helpers are used on, where a
 *  price/holder-count/liquidity value simply won't have been sampled if it were structurally 0). */
export function pctChange(from: number, to: number): number {
  if (from === 0) return to === 0 ? 0 : to > 0 ? Infinity : -Infinity;
  return ((to - from) / from) * 100;
}

/** Percent decline from the window's peak to its most recent (last) value. Always >= 0 since
 *  the peak is the max of the series, which includes the last value. */
export function drawdownFromPeak(prices: number[]): number {
  if (prices.length === 0) return 0;
  const peak = Math.max(...prices);
  const last = prices[prices.length - 1]!;
  if (peak <= 0) return 0;
  return ((peak - last) / peak) * 100;
}

/** True when the high/low band width of `prices` is within `bandPct` (relative to the low). */
export function isConsolidating(prices: number[], bandPct: number): boolean {
  if (prices.length === 0) return false;
  const max = Math.max(...prices);
  const min = Math.min(...prices);
  if (min <= 0) return false;
  const widthPct = ((max - min) / min) * 100;
  return widthPct <= bandPct;
}

/** Local minima: interior points <= both neighbors, in series order. */
function localMinima(prices: number[]): number[] {
  const minima: number[] = [];
  for (let i = 1; i < prices.length - 1; i++) {
    if (prices[i]! <= prices[i - 1]! && prices[i]! <= prices[i + 1]!) minima.push(prices[i]!);
  }
  return minima;
}

/** True when the series' local minima form a strictly increasing sequence (needs >= 2 minima
 *  to judge a trend at all -- fewer is treated as "no structure", not a guess either way). */
export function hasHigherLows(prices: number[]): boolean {
  const minima = localMinima(prices);
  if (minima.length < 2) return false;
  for (let i = 1; i < minima.length; i++) if (minima[i]! <= minima[i - 1]!) return false;
  return true;
}

/** True when the series' local minima form a strictly decreasing sequence. Used both to veto
 *  the price condition's "no aggressive lower-lows" clause and as a red-flag input. */
export function hasLowerLows(prices: number[]): boolean {
  const minima = localMinima(prices);
  if (minima.length < 2) return false;
  for (let i = 1; i < minima.length; i++) if (minima[i]! >= minima[i - 1]!) return false;
  return true;
}

function mean(values: number[]): number {
  return values.reduce((a, b) => a + b, 0) / values.length;
}

/** Factory, not a shared constant -- callers must never get a reference-shared object back. */
function insufficient(): AccumCondition {
  return { met: false, strong: false, detail: 'insufficient data' };
}

// ---------------------------------------------------------------------------
// Condition evaluators -- each takes plain arrays/numbers + the cfg slice.
// ---------------------------------------------------------------------------

/** Design §2.1: consolidation-or-higher-lows, after a real dump, with no aggressive lower lows.
 *  `fullPrices` spans the whole window (drawdown + structure); `recentPrices` is the
 *  recentSubWindowH slice (consolidation band). Strong (user-ratified cap): drawdown within
 *  [2x dumpDrawdownPct, maxStrongDrawdownPct] -- a deeper dump is stronger conviction only up to
 *  a point; beyond maxStrongDrawdownPct it reads as a catastrophe, not a meaningful dump. */
export function evaluatePriceCondition(
  fullPrices: number[],
  recentPrices: number[],
  cfg: AccumulationConfig,
): AccumCondition {
  if (fullPrices.length < cfg.minSamples.price) return insufficient();
  const consolidating = isConsolidating(recentPrices, cfg.consolidationBandPct);
  const higherLows = hasHigherLows(fullPrices);
  const lowerLows = hasLowerLows(fullPrices);
  const drawdown = drawdownFromPeak(fullPrices);
  const structureOk = (consolidating || higherLows) && !lowerLows;
  const met = structureOk && drawdown >= cfg.dumpDrawdownPct;
  const strong = met && drawdown >= cfg.dumpDrawdownPct * 2 && drawdown <= cfg.maxStrongDrawdownPct;
  return {
    met,
    strong,
    detail: `drawdown ${drawdown.toFixed(1)}% (need >=${cfg.dumpDrawdownPct}%, strong band [${cfg.dumpDrawdownPct * 2},${cfg.maxStrongDrawdownPct}]); consolidating=${consolidating}, higherLows=${higherLows}, lowerLows=${lowerLows}`,
  };
}

/** Design §2.2: net holder growth over the window. Strong: >= strongHolderGrowthPct. */
export function evaluateHoldersCondition(holderValues: number[], cfg: AccumulationConfig): AccumCondition {
  if (holderValues.length < cfg.minSamples.holders) return insufficient();
  const growth = pctChange(holderValues[0]!, holderValues[holderValues.length - 1]!);
  const met = growth >= cfg.minHolderGrowthPct;
  const strong = met && growth >= cfg.strongHolderGrowthPct;
  return {
    met,
    strong,
    detail: `holders ${holderValues[0]}->${holderValues[holderValues.length - 1]} (${growth.toFixed(1)}% growth, need >=${cfg.minHolderGrowthPct}%)`,
  };
}

/** Design §2.3 (honest proxy, no keyless unique-buyer data): buys-count rising over the FULL
 *  window AND holders rising. Strong (decorrelated from holders growth, reviewer-ratified):
 *  buys-count growth itself reaches strongBuysGrowthPct -- no longer echoes holders.strong
 *  toward the >=4-strong gate. */
export function evaluateBuyersCondition(
  buysFull: number[],
  holderValues: number[],
  cfg: AccumulationConfig,
): AccumCondition {
  if (buysFull.length < cfg.minSamples.price || holderValues.length < cfg.minSamples.holders) {
    return insufficient();
  }
  const buysDelta = buysFull[buysFull.length - 1]! - buysFull[0]!;
  const holdersGrowth = pctChange(holderValues[0]!, holderValues[holderValues.length - 1]!);
  const buysGrowthPct = pctChange(buysFull[0]!, buysFull[buysFull.length - 1]!);
  const met = buysDelta > 0 && holdersGrowth > 0;
  const strong = met && buysGrowthPct >= cfg.strongBuysGrowthPct;
  return {
    met,
    strong,
    detail: `buys delta ${buysDelta} (${buysGrowthPct.toFixed(1)}% buys growth, need >=${cfg.strongBuysGrowthPct}% for strong; proxy met via buys rising AND holders rising, ${holdersGrowth.toFixed(1)}% holder growth)`,
  };
}

/** Design §2.4: buys > sells averaged over the recent sub-window. Strong: ratio >= strongBuySellRatio.
 *  Requires >= minSamples.recent points with BOTH buys and sells present in the recent sub-window,
 *  else insufficient data (a 1-2 point average is not a trend). */
export function evaluateNetBuyCondition(
  recentBuys: number[],
  recentSells: number[],
  cfg: AccumulationConfig,
): AccumCondition {
  if (recentBuys.length < cfg.minSamples.recent || recentSells.length < cfg.minSamples.recent) {
    return insufficient();
  }
  const avgBuys = mean(recentBuys);
  const avgSells = mean(recentSells);
  const met = avgBuys > avgSells;
  const ratio = avgSells === 0 ? (avgBuys > 0 ? Infinity : 0) : avgBuys / avgSells;
  const strong = met && ratio >= cfg.strongBuySellRatio;
  return {
    met,
    strong,
    detail: `avg buys ${avgBuys.toFixed(1)} vs avg sells ${avgSells.toFixed(1)} (ratio ${ratio === Infinity ? 'inf' : ratio.toFixed(2)}, need >=${cfg.strongBuySellRatio} for strong)`,
  };
}

/** Design §2.5: top10Pct hasn't fallen more than topSellTolerancePct (percentage POINTS, since
 *  top10Pct is already itself a percentage -- see task report interpretation calls). Strong:
 *  tracked wallets show net inflow with >= minAccumClips separate buys. tracked===null => still
 *  MET via top10 stability, but never strong (no smart-money evidence to confirm multi-clip buying). */
export function evaluateTopWalletsCondition(
  top10Values: number[],
  tracked: { netInflowSol: number; buyClips: number } | null,
  cfg: AccumulationConfig,
): AccumCondition {
  if (top10Values.length < 2) return insufficient();
  const drop = top10Values[0]! - top10Values[top10Values.length - 1]!; // positive = top10 share shrank
  const met = drop <= cfg.topSellTolerancePct;
  const strong = met && tracked !== null && tracked.netInflowSol > 0 && tracked.buyClips >= cfg.minAccumClips;
  const trackedNote = tracked === null
    ? 'no tracked-wallet data (strong unreachable)'
    : `tracked netInflow=${tracked.netInflowSol}, clips=${tracked.buyClips}`;
  return {
    met,
    strong,
    detail: `top10 ${top10Values[0]}%->${top10Values[top10Values.length - 1]}% (drop ${drop.toFixed(1)}pp, tolerance ${cfg.topSellTolerancePct}pp); ${trackedNote}`,
  };
}

/** Design §2.6, user-ratified "stable-or-increasing" reading (doc line 90): liquidity growth of
 *  ANY size passes -- met = change >= -liqStabilityPct (only a decline beyond the stability band
 *  fails) AND no single-step drop >= liqPullPct. Strong: met AND change >= 0 (non-declining). */
export function evaluateLiquidityCondition(liquidityValues: number[], cfg: AccumulationConfig): AccumCondition {
  if (liquidityValues.length < cfg.minSamples.price) return insufficient();
  const change = pctChange(liquidityValues[0]!, liquidityValues[liquidityValues.length - 1]!);
  let maxStepDrop = 0;
  for (let i = 1; i < liquidityValues.length; i++) {
    const step = pctChange(liquidityValues[i - 1]!, liquidityValues[i]!);
    if (step < 0 && -step > maxStepDrop) maxStepDrop = -step;
  }
  const noPullStep = maxStepDrop < cfg.liqPullPct;
  const met = change >= -cfg.liqStabilityPct && noPullStep;
  const strong = met && change >= 0;
  return {
    met,
    strong,
    detail: `liquidity change ${change.toFixed(1)}% (met if >=-${cfg.liqStabilityPct}%, strong if >=0% -- growth of any size passes), max single-step drop ${maxStepDrop.toFixed(1)}% (pull threshold ${cfg.liqPullPct}%)`,
  };
}

// ---------------------------------------------------------------------------
// Red flags (veto) -- computed FIRST, but conditions are always fully computed/reported too.
// ---------------------------------------------------------------------------

function detectRedFlags(input: AccumInput, cfg: AccumulationConfig): string[] {
  const flags: string[] = [];

  const fullPrices = input.points.filter((p) => p.price !== null).map((p) => p.price!);
  const volumes = input.points.filter((p) => p.volume !== null).map((p) => p.volume!);
  const validLiquidity = input.points.filter((p) => p.liquidity !== null).map((p) => p.liquidity!);
  const holderValues = input.holders.map((h) => h.holders);
  const top10Values = input.top10Pct.map((t) => t.pct);

  // 1. Wash trading: a single point's volume spikes far above the average of all OTHER points
  //    while holders stayed roughly flat over the window (no organic growth behind the volume).
  //    Baseline is leave-one-out (user-ratified): the spiking point itself is excluded from its
  //    own comparison average, so a single spike can't inflate the very baseline it's judged
  //    against.
  //    NOTE: `volume`/`buys`/`sells` come from DEX Screener as ROLLING 24h counters, not
  //    per-snapshot deltas -- so a real spike at sample time is smoothed across the trailing 24h
  //    window it's embedded in by the time it's observed here. This damps how sharply this
  //    detector can react; washVolumeMult may need revisiting once real production history
  //    accumulates and we can see how rolling-window smoothing actually shapes these ratios.
  if (volumes.length >= 2 && holderValues.length >= 2) {
    const holdersGrowth = Math.abs(pctChange(holderValues[0]!, holderValues[holderValues.length - 1]!));
    if (holdersGrowth <= cfg.washHolderGrowthPct) {
      for (let i = 0; i < volumes.length; i++) {
        const others = volumes.filter((_, j) => j !== i);
        const avgOthers = mean(others);
        if (avgOthers > 0 && volumes[i]! >= cfg.washVolumeMult * avgOthers) {
          flags.push(
            `wash trading suspected: volume spike ${volumes[i]} >= ${cfg.washVolumeMult}x baseline avg ${avgOthers.toFixed(0)} with holders flat (${holdersGrowth.toFixed(1)}%)`,
          );
          break;
        }
      }
    }
  }

  // 2. Top-wallet dump: top10Pct fell by >= topDumpPct across the window.
  if (top10Values.length >= 2) {
    const drop = top10Values[0]! - top10Values[top10Values.length - 1]!;
    if (drop >= cfg.topDumpPct) {
      flags.push(`top-10 holders dumped: dropped ${drop.toFixed(1)}pp (>= ${cfg.topDumpPct}pp)`);
    }
  }

  // 2b. Extreme concentration (user-ratified, doc §4): rising top10Pct is otherwise read as a
  //     whale-accumulation positive (see topWallets condition) -- but once the LATEST top10Pct
  //     crosses extremeTop10Pct, that's concentration risk regardless of trend direction, and it
  //     vetoes outright.
  if (top10Values.length > 0) {
    const latest = top10Values[top10Values.length - 1]!;
    if (latest >= cfg.extremeTop10Pct) {
      flags.push(`extreme concentration: top10 at ${latest.toFixed(1)}% (>= ${cfg.extremeTop10Pct}%)`);
    }
  }

  // 3. Liquidity pull: any single consecutive-step drop >= liqPullPct.
  if (validLiquidity.length >= 2) {
    for (let i = 1; i < validLiquidity.length; i++) {
      const step = pctChange(validLiquidity[i - 1]!, validLiquidity[i]!);
      if (step <= -cfg.liqPullPct) {
        flags.push(`liquidity pulled: single-step drop ${Math.abs(step).toFixed(1)}% (>= ${cfg.liqPullPct}%)`);
        break;
      }
    }
  }

  // 4. Consistent lower lows with declining volume.
  if (fullPrices.length >= cfg.minSamples.price && volumes.length >= 2) {
    if (hasLowerLows(fullPrices) && pctChange(volumes[0]!, volumes[volumes.length - 1]!) < 0) {
      flags.push('consistent lower lows with declining volume');
    }
  }

  // 5. Sharp distribution: an earlier sub-window looked like net buying, but the recent
  //    sub-window shows sells spiking (own dedicated threshold, distributionSellMult -- no
  //    longer borrows washVolumeMult) and now dominating buys.
  //    NOTE: same rolling-24h-counter caveat as red flag 1 -- `buys`/`sells` are DEX Screener's
  //    rolling 24h counts, not per-sample deltas, so the earlier-vs-recent comparison is really
  //    comparing two overlapping smoothed windows. distributionSellMult may need review once
  //    real history shows how much this damps genuine sell spikes.
  if (input.points.length > 0) {
    const lastTs = input.points[input.points.length - 1]!.ts;
    const subStart = lastTs.getTime() - cfg.recentSubWindowH * 3_600_000;
    const pairs = input.points.filter((p) => p.buys !== null && p.sells !== null);
    const earlier = pairs.filter((p) => p.ts.getTime() < subStart);
    const recent = pairs.filter((p) => p.ts.getTime() >= subStart);
    if (earlier.length > 0 && recent.length > 0) {
      const earlierAvgBuys = mean(earlier.map((p) => p.buys!));
      const earlierAvgSells = mean(earlier.map((p) => p.sells!));
      const recentAvgBuys = mean(recent.map((p) => p.buys!));
      const recentAvgSells = mean(recent.map((p) => p.sells!));
      const wasAccumulating = earlierAvgBuys > earlierAvgSells;
      const sellSpike = earlierAvgSells > 0 && recentAvgSells / earlierAvgSells >= cfg.distributionSellMult;
      const distributionReversal = recentAvgSells > recentAvgBuys;
      if (wasAccumulating && sellSpike && distributionReversal) {
        flags.push('sharp distribution: sell-count spike after an earlier accumulation-looking window');
      }
    }
  }

  return flags;
}

// ---------------------------------------------------------------------------
// The detector
// ---------------------------------------------------------------------------

/** Pure, deterministic. See design §2 / plan Task 4 for the full semantics:
 *  - Red flags are computed FIRST and veto to 'none', but every condition is still computed
 *    and reported (the UI shows why).
 *  - accumulation = ALL 6 conditions met AND no red flags.
 *  - high_confidence = accumulation AND >= 4 conditions strongly met.
 *  - watch = 4-5 met, no red flags.
 *  - Insufficient data for a condition's series => met:false, detail:'insufficient data' --
 *    never guessed. */
export function detectAccumulation(input: AccumInput, cfg: AccumulationConfig): AccumulationResult {
  const lastTs = input.points.length > 0 ? input.points[input.points.length - 1]!.ts : null;
  const subStart = lastTs ? lastTs.getTime() - cfg.recentSubWindowH * 3_600_000 : Number.NEGATIVE_INFINITY;

  const validPricePoints = input.points.filter((p) => p.price !== null);
  const fullPrices = validPricePoints.map((p) => p.price!);
  const recentPrices = validPricePoints.filter((p) => p.ts.getTime() >= subStart).map((p) => p.price!);

  const holderValues = input.holders.map((h) => h.holders);

  const buysFull = input.points.filter((p) => p.buys !== null).map((p) => p.buys!);

  const buySellPairs = input.points.filter((p) => p.buys !== null && p.sells !== null);
  const recentPairs = buySellPairs.filter((p) => p.ts.getTime() >= subStart);
  const recentBuys = recentPairs.map((p) => p.buys!);
  const recentSells = recentPairs.map((p) => p.sells!);

  const top10Values = input.top10Pct.map((t) => t.pct);
  const trackedForTop = input.tracked
    ? { netInflowSol: input.tracked.netInflowSol, buyClips: input.tracked.buyClips }
    : null;

  const liquidityValues = input.points.filter((p) => p.liquidity !== null).map((p) => p.liquidity!);

  const conditions = {
    price: evaluatePriceCondition(fullPrices, recentPrices, cfg),
    holders: evaluateHoldersCondition(holderValues, cfg),
    buyers: evaluateBuyersCondition(buysFull, holderValues, cfg),
    netBuy: evaluateNetBuyCondition(recentBuys, recentSells, cfg),
    topWallets: evaluateTopWalletsCondition(top10Values, trackedForTop, cfg),
    liquidity: evaluateLiquidityCondition(liquidityValues, cfg),
  };

  const redFlags = detectRedFlags(input, cfg);

  const conditionList = Object.values(conditions);
  const metCount = conditionList.filter((c) => c.met).length;
  const strongCount = conditionList.filter((c) => c.strong).length;

  let status: AccumulationResult['status'];
  if (redFlags.length > 0) {
    status = 'none'; // veto takes precedence over any confluence
  } else if (metCount === 6) {
    status = strongCount >= 4 ? 'high_confidence' : 'accumulation';
  } else if (metCount >= 4) {
    status = 'watch';
  } else {
    status = 'none';
  }

  return { status, conditions, redFlags, metCount };
}
