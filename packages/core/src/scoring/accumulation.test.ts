import { describe, it, expect } from 'vitest';
import {
  pctChange, drawdownFromPeak, isConsolidating, hasHigherLows, hasLowerLows,
  evaluatePriceCondition, evaluateHoldersCondition, evaluateBuyersCondition,
  evaluateNetBuyCondition, evaluateTopWalletsCondition, evaluateLiquidityCondition,
  detectAccumulation,
  type AccumInput, type AccumSeriesPoint,
} from './accumulation.js';
import { DEFAULT_V3_CONFIG } from './config.js';

const cfg = DEFAULT_V3_CONFIG.accumulation!;

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

describe('pctChange', () => {
  it('computes a positive change: 100 -> 110 is +10%', () => {
    expect(pctChange(100, 110)).toBeCloseTo(10);
  });
  it('computes a negative change: 100 -> 90 is -10%', () => {
    expect(pctChange(100, 90)).toBeCloseTo(-10);
  });
  it('0 -> 0 is 0% (no guessed direction); 0 -> positive is +Infinity (documented edge case)', () => {
    expect(pctChange(0, 0)).toBe(0);
    expect(pctChange(0, 50)).toBe(Infinity);
  });
});

describe('drawdownFromPeak', () => {
  it('peak 12, last 6 -> 50% drawdown', () => {
    expect(drawdownFromPeak([10, 12, 6])).toBeCloseTo(50);
  });
  it('flat series -> 0% drawdown', () => {
    expect(drawdownFromPeak([5, 5, 5])).toBe(0);
  });
});

describe('isConsolidating', () => {
  it('narrow band (max 10.5, min 9.8 -> width 7.14%) within 12% -> true', () => {
    expect(isConsolidating([10, 10.5, 9.8, 10.2], 12)).toBe(true);
  });
  it('wide band (max 15, min 8 -> width 87.5%) exceeds 12% -> false', () => {
    expect(isConsolidating([10, 15, 8], 12)).toBe(false);
  });
});

describe('hasHigherLows', () => {
  // Local minima (interior point <= both neighbors): idx1=8, idx3=8.5, idx5 fails (9.2 vs 9,9.5 no).
  // minima sequence [8, 8.5] is strictly increasing.
  it('rising local minima -> true', () => {
    expect(hasHigherLows([10, 8, 9, 8.5, 9, 9.2, 9.5])).toBe(true);
  });
  // Local minima here are [9, 8] (falling) -> not higher lows.
  it('falling local minima -> false', () => {
    expect(hasHigherLows([10, 9, 9.5, 8, 8.5, 7])).toBe(false);
  });
  it('monotonic series has < 2 local minima -> false (insufficient structure)', () => {
    expect(hasHigherLows([1, 2, 3, 4])).toBe(false);
  });
});

describe('hasLowerLows', () => {
  // Same series as the hasHigherLows falling case: minima [9, 8] strictly decreasing.
  it('falling local minima -> true', () => {
    expect(hasLowerLows([10, 9, 9.5, 8, 8.5, 7])).toBe(true);
  });
  it('rising local minima -> false', () => {
    expect(hasLowerLows([10, 8, 9, 8.5, 9, 9.2, 9.5])).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Condition evaluators (each: met / unmet / strong [/ insufficient-data])
// ---------------------------------------------------------------------------

describe('evaluatePriceCondition', () => {
  // 13 points (>= minSamples.price=12). Peak 100 (idx0), last 35 (idx12).
  // drawdown = (100-35)/100*100 = 65% (>=25 met, >=50 strong).
  // Local minima: idx7=33, idx9=33.5, idx11=34 -> strictly increasing -> higherLows=true, lowerLows=false.
  // recentPrices (last 4) = [33.5,34.5,34,35]; width=(35-33.5)/33.5*100=4.48% <=12 -> consolidating=true.
  const fullPrices = [100, 95, 80, 60, 45, 38, 34, 33, 34, 33.5, 34.5, 34, 35];
  const recentPrices = [33.5, 34.5, 34, 35];

  it('met + strong: deep drawdown (65%) with higher lows and consolidation', () => {
    const r = evaluatePriceCondition(fullPrices, recentPrices, cfg);
    expect(r.met).toBe(true);
    expect(r.strong).toBe(true);
  });

  it('met, not strong: shallower drawdown (30%, >=25 but <50)', () => {
    // 12 values, peak 100 idx0, last 70 idx11. Local minima [70,70] (equal) -> neither higher nor
    // lower lows, so met relies on consolidating(recentPrices) alone.
    const prices = [100, 90, 85, 80, 75, 72, 70, 70.5, 70, 70.5, 71, 70];
    const recent = [70, 70.5, 71, 70.5, 70]; // width (71-70)/70*100=1.43% <=12 -> consolidating
    const r = evaluatePriceCondition(prices, recent, cfg);
    expect(r.met).toBe(true);
    expect(r.strong).toBe(false);
  });

  it('unmet: drawdown too shallow (15% < 25%) despite consolidation', () => {
    const prices = [100, 95, 90, 88, 86, 85, 85.5, 85, 85.2, 85, 85.5, 85];
    const recent = [85, 85.5, 85, 85.2, 85];
    const r = evaluatePriceCondition(prices, recent, cfg);
    expect(r.met).toBe(false);
  });

  it('unmet: aggressive lower-lows vetoes even a huge drawdown (85%)', () => {
    // Local minima [70,50,35,25,20] strictly decreasing -> lowerLows=true -> structure vetoed.
    const prices = [100, 70, 90, 50, 80, 35, 75, 25, 70, 20, 65, 15];
    const r = evaluatePriceCondition(prices, [65, 15], cfg);
    expect(hasLowerLows(prices)).toBe(true);
    expect(r.met).toBe(false);
  });

  it('insufficient data: fewer than minSamples.price (12) valid points', () => {
    const r = evaluatePriceCondition([100, 90, 80, 70, 60], [70, 60], cfg);
    expect(r.met).toBe(false);
    expect(r.strong).toBe(false);
    expect(r.detail).toBe('insufficient data');
  });
});

describe('evaluateHoldersCondition', () => {
  it('met + strong: 1000 -> 1100 is +10% (>= strongHolderGrowthPct 5)', () => {
    const r = evaluateHoldersCondition([1000, 1030, 1060, 1100], cfg);
    expect(r.met).toBe(true);
    expect(r.strong).toBe(true);
  });
  it('met, not strong: 1000 -> 1030 is +3% (>= minHolderGrowthPct 2, < 5)', () => {
    const r = evaluateHoldersCondition([1000, 1015, 1020, 1030], cfg);
    expect(r.met).toBe(true);
    expect(r.strong).toBe(false);
  });
  it('unmet (0% growth) is distinguished from insufficient data', () => {
    const r = evaluateHoldersCondition([1000, 1000, 1000, 1000], cfg);
    expect(r.met).toBe(false);
    expect(r.detail).not.toBe('insufficient data');
    expect(r.detail).toContain('0.0%');
  });
  it('insufficient data: fewer than minSamples.holders (4) samples', () => {
    const r = evaluateHoldersCondition([1000, 1010, 1020], cfg);
    expect(r.met).toBe(false);
    expect(r.strong).toBe(false);
    expect(r.detail).toBe('insufficient data');
  });
});

describe('evaluateBuyersCondition (proxy: buys-count rising AND holders rising)', () => {
  it('met + strong: buys delta > 0 and holders growth 10% (>= strong)', () => {
    const buysFull = [50, 52, 55, 58, 60, 63, 65, 68, 70, 73, 76, 85];
    const r = evaluateBuyersCondition(buysFull, [1000, 1030, 1060, 1100], cfg);
    expect(r.met).toBe(true);
    expect(r.strong).toBe(true);
  });
  it('met, not strong: holders growth only 3%', () => {
    const buysFull = [50, 52, 55, 58, 60, 63, 65, 68, 70, 73, 76, 85];
    const r = evaluateBuyersCondition(buysFull, [1000, 1015, 1020, 1030], cfg);
    expect(r.met).toBe(true);
    expect(r.strong).toBe(false);
  });
  it('unmet: buys-count falling even though holders rise', () => {
    const buysFull = [90, 85, 80, 75, 70, 65, 60, 58, 55, 50, 48, 45];
    const r = evaluateBuyersCondition(buysFull, [1000, 1030, 1060, 1100], cfg);
    expect(r.met).toBe(false);
  });
  it('insufficient data: holders series below minSamples.holders even though buys is long enough', () => {
    const buysFull = [50, 52, 55, 58, 60, 63, 65, 68, 70, 73, 76, 85];
    const r = evaluateBuyersCondition(buysFull, [1000, 1010, 1020], cfg);
    expect(r.detail).toBe('insufficient data');
  });
});

describe('evaluateNetBuyCondition', () => {
  it('met + strong: avg buys 78.5 vs avg sells 35.75, ratio 2.20 (>= strongBuySellRatio 1.5)', () => {
    const r = evaluateNetBuyCondition([73, 76, 80, 85], [40, 38, 35, 30], cfg);
    expect(r.met).toBe(true);
    expect(r.strong).toBe(true);
  });
  it('met, not strong: avg buys 53 vs avg sells 43.5, ratio 1.22 (< 1.5)', () => {
    const r = evaluateNetBuyCondition([50, 52, 54, 56], [45, 44, 43, 42], cfg);
    expect(r.met).toBe(true);
    expect(r.strong).toBe(false);
  });
  it('unmet: sells outweigh buys', () => {
    const r = evaluateNetBuyCondition([30, 28, 32, 29], [50, 52, 48, 55], cfg);
    expect(r.met).toBe(false);
  });
  it('insufficient data: empty recent sub-window', () => {
    const r = evaluateNetBuyCondition([], [], cfg);
    expect(r.detail).toBe('insufficient data');
  });
});

describe('evaluateTopWalletsCondition', () => {
  it('met + strong: top10 drop 1pp (<=2 tolerance), tracked net-inflow positive with >=3 clips', () => {
    const r = evaluateTopWalletsCondition([20, 19.5, 19], { netInflowSol: 5, buyClips: 4 }, cfg);
    expect(r.met).toBe(true);
    expect(r.strong).toBe(true);
  });
  it('tracked === null: still MET via top10 stability, but never strong', () => {
    const r = evaluateTopWalletsCondition([20, 19.5, 19], null, cfg);
    expect(r.met).toBe(true);
    expect(r.strong).toBe(false);
  });
  it('met, not strong: tracked present but buyClips (1) below minAccumClips (3)', () => {
    const r = evaluateTopWalletsCondition([20, 19.5, 19], { netInflowSol: 5, buyClips: 1 }, cfg);
    expect(r.met).toBe(true);
    expect(r.strong).toBe(false);
  });
  it('unmet: top10 dropped 5pp (> topSellTolerancePct 2)', () => {
    const r = evaluateTopWalletsCondition([20, 17, 15], { netInflowSol: 5, buyClips: 4 }, cfg);
    expect(r.met).toBe(false);
  });
  it('insufficient data: empty top10 history', () => {
    const r = evaluateTopWalletsCondition([], null, cfg);
    expect(r.met).toBe(false);
    expect(r.detail).toBe('insufficient data');
  });
  it('insufficient data: a single top10 sample cannot show a trend', () => {
    const r = evaluateTopWalletsCondition([20], null, cfg);
    expect(r.detail).toBe('insufficient data');
  });
});

describe('evaluateLiquidityCondition', () => {
  // 12 values, first 50000 last 50500 -> change 1% (<=15 stable, <=7.5 strong band); no big single step.
  const stableStrong = [50000, 50200, 49800, 50100, 50300, 49900, 50000, 50200, 50400, 50100, 50300, 50500];

  it('met + strong: 1% overall change, no single-step pull', () => {
    const r = evaluateLiquidityCondition(stableStrong, cfg);
    expect(r.met).toBe(true);
    expect(r.strong).toBe(true);
  });
  it('met, not strong: 10% overall change (between 7.5% and 15%)', () => {
    const gradual = [50000, 50450, 50900, 51350, 51800, 52250, 52700, 53150, 53600, 54050, 54500, 55000];
    const r = evaluateLiquidityCondition(gradual, cfg);
    expect(r.met).toBe(true);
    expect(r.strong).toBe(false);
  });
  it('unmet: overall change 20% exceeds liqStabilityPct (15%)', () => {
    const drifting = [50000, 50900, 51800, 52700, 53600, 54500, 55400, 56300, 57200, 58100, 59000, 60000];
    const r = evaluateLiquidityCondition(drifting, cfg);
    expect(r.met).toBe(false);
  });
  it('unmet: single-step drop of 30% (>= liqPullPct 25%) vetoes met despite stable start/end', () => {
    const pulled = [50000, 50100, 35000, 45000, 48000, 49000, 49500, 49800, 50000, 50100, 50300, 50500];
    const r = evaluateLiquidityCondition(pulled, cfg);
    expect(r.met).toBe(false);
  });
  it('insufficient data: fewer than minSamples.price (12) points', () => {
    const r = evaluateLiquidityCondition([50000, 50100, 49900, 50200, 50000], cfg);
    expect(r.detail).toBe('insufficient data');
  });
});

// ---------------------------------------------------------------------------
// detectAccumulation: full-input status gates, red flags, veto precedence
// ---------------------------------------------------------------------------

const T0 = new Date('2026-01-01T00:00:00Z');
const h = (hoursOffset: number): Date => new Date(T0.getTime() + hoursOffset * 3_600_000);
const HOUR_OFFSETS = [-24, -22, -20, -18, -16, -14, -12, -10, -8, -6, -4, -2, 0];

interface BaselineOverrides {
  prices?: number[];
  liquidity?: number[];
  volumes?: number[];
  buys?: number[];
  sells?: number[];
  holders?: number[];
  holderOffsets?: number[];
  top10?: number[];
  top10Offsets?: number[];
  tracked?: AccumInput['tracked'];
}

/**
 * A fully "high_confidence" baseline: all 6 conditions met and strongly met, no red flags.
 * See the price/holders/buyers/netBuy/topWallets/liquidity evaluator tests above for the
 * per-metric math this reuses. Tests below tweak one slice at a time via overrides.
 */
function baseline(o: BaselineOverrides = {}): AccumInput {
  const prices = o.prices ?? [100, 95, 80, 60, 45, 38, 34, 33, 34, 33.5, 34.5, 34, 35];
  const liquidity = o.liquidity ?? [50000, 50200, 49800, 50100, 50300, 49900, 50000, 50200, 50400, 50100, 50300, 50200, 50500];
  const volumes = o.volumes ?? [1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000];
  const buys = o.buys ?? [50, 52, 55, 58, 60, 63, 65, 68, 70, 73, 76, 80, 85];
  const sells = o.sells ?? [60, 58, 56, 54, 52, 50, 48, 45, 42, 40, 38, 35, 30];

  const points: AccumSeriesPoint[] = HOUR_OFFSETS.map((offset, i) => ({
    ts: h(offset),
    price: prices[i] ?? null,
    liquidity: liquidity[i] ?? null,
    volume: volumes[i] ?? null,
    buys: buys[i] ?? null,
    sells: sells[i] ?? null,
  }));

  const holderValues = o.holders ?? [1000, 1030, 1060, 1100];
  const holderOffsets = o.holderOffsets ?? [-24, -16, -8, 0];
  const holders = holderOffsets.map((offset, i) => ({ ts: h(offset), holders: holderValues[i]! }));

  const top10Values = o.top10 ?? [20, 19.5, 19];
  const top10Offsets = o.top10Offsets ?? [-24, -12, 0];
  const top10Pct = top10Offsets.map((offset, i) => ({ ts: h(offset), pct: top10Values[i]! }));

  const tracked = o.tracked === undefined
    ? { netInflowSol: 5, buyClips: 4, topWalletSells: 0 }
    : o.tracked;

  return { points, holders, top10Pct, tracked };
}

describe('detectAccumulation: status gates', () => {
  it('baseline: all 6 met and strongly met, no red flags -> high_confidence', () => {
    const r = detectAccumulation(baseline(), cfg);
    expect(r.redFlags).toEqual([]);
    expect(r.metCount).toBe(6);
    expect(r.status).toBe('high_confidence');
  });

  it('all 6 met but fewer than 4 strong -> accumulation (not high_confidence)', () => {
    // Weaken holders/buyers/netBuy to met-but-not-strong; price/topWallets/liquidity stay strong.
    // strongCount = 3 (price, topWallets, liquidity) < 4.
    const input = baseline({
      holders: [1000, 1010, 1020, 1030], // +3% (met, not strong)
      sells: [60, 58, 56, 54, 52, 50, 48, 45, 42, 60, 58, 55, 50], // recent-4 sells raised -> ratio 1.41 (met, not strong)
    });
    const r = detectAccumulation(input, cfg);
    expect(r.redFlags).toEqual([]);
    expect(r.metCount).toBe(6);
    expect(r.status).toBe('accumulation');
  });

  it('exactly 5 conditions met, no red flags -> watch', () => {
    // Only liquidity fails (20% overall drift > 15% stability); the other 5 stay baseline-met.
    const drifting = [50000, 50900, 51800, 52700, 53600, 54500, 55400, 56300, 57200, 58100, 59000, 60000, 60000];
    const input = baseline({ liquidity: drifting });
    const r = detectAccumulation(input, cfg);
    expect(r.conditions.liquidity.met).toBe(false);
    expect(r.metCount).toBe(5);
    expect(r.redFlags).toEqual([]);
    expect(r.status).toBe('watch');
  });

  it('exactly 4 conditions met, no red flags -> watch', () => {
    // holders unmet (+1%, below minHolderGrowthPct=2 but still >0 so buyers stays met -- buyers
    // reads the FULL-window buys delta, which we leave at baseline's positive trend) and netBuy
    // unmet (recent sub-window sells raised above recent buys) -> metCount=4.
    const input = baseline({
      holders: [1000, 1005, 1008, 1010], // +1.0%
      sells: [60, 58, 56, 54, 52, 50, 48, 45, 42, 90, 92, 95, 100], // recent-4 sells now dominate (avg 94.25 > recent buys avg 78.5)
    });
    const r = detectAccumulation(input, cfg);
    expect(r.conditions.holders.met).toBe(false);
    expect(r.conditions.buyers.met).toBe(true);
    expect(r.conditions.netBuy.met).toBe(false);
    expect(r.metCount).toBe(4);
    expect(r.redFlags).toEqual([]);
    expect(r.status).toBe('watch');
  });

  it('fewer than 4 met, no red flags -> none', () => {
    const input = baseline({
      holders: [1000, 1000, 1000, 1000], // 0% growth -> unmet, and knocks out buyers too (holdersGrowth not > 0)
      sells: [60, 58, 56, 54, 52, 50, 48, 45, 42, 90, 92, 95, 100], // netBuy unmet too
      liquidity: [50000, 50900, 51800, 52700, 53600, 54500, 55400, 56300, 57200, 58100, 59000, 60000, 60000],
    });
    const r = detectAccumulation(input, cfg);
    expect(r.metCount).toBeLessThan(4);
    expect(r.status).toBe('none');
  });
});

describe('detectAccumulation: red flags (veto)', () => {
  it('wash trading: volume spike (5x baseline) with flat holders (0.5%) -> none', () => {
    const volumes = [1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 5000, 1000, 1000, 1000];
    const input = baseline({ holders: [1000, 1002, 1003, 1005], volumes }); // growth 0.5% <= washHolderGrowthPct
    const r = detectAccumulation(input, cfg);
    expect(r.redFlags.some((f) => f.includes('wash'))).toBe(true);
    expect(r.status).toBe('none');
  });

  it('top-10 dump: dropped 15pp (>= topDumpPct 5) -> none', () => {
    const input = baseline({ top10: [20, 10, 5] });
    const r = detectAccumulation(input, cfg);
    expect(r.redFlags.some((f) => f.includes('dumped'))).toBe(true);
    expect(r.status).toBe('none');
  });

  it('liquidity pull: single-step 30% drop -> none, even with 5 other conditions still met', () => {
    // Veto precedence: without the flag this would be metCount=5 -> 'watch'. The flag forces 'none'.
    const pulled = [50000, 50100, 35000, 45000, 48000, 49000, 49500, 49800, 50000, 50100, 50300, 50500, 50600];
    const input = baseline({ liquidity: pulled });
    const r = detectAccumulation(input, cfg);
    expect(r.conditions.liquidity.met).toBe(false);
    expect(r.metCount).toBe(5); // the other 5 conditions are still baseline-met
    expect(r.redFlags.some((f) => f.includes('pulled'))).toBe(true);
    expect(r.status).toBe('none'); // veto precedence: 5-met would otherwise be 'watch'
  });

  it('consistent lower lows with declining volume -> none', () => {
    const lowerLowsPrices = [100, 70, 90, 50, 80, 35, 75, 25, 70, 20, 65, 15, 10];
    const decliningVolume = [2000, 1900, 1800, 1700, 1600, 1500, 1400, 1300, 1200, 1100, 1000, 900, 800];
    const input = baseline({ prices: lowerLowsPrices, volumes: decliningVolume });
    const r = detectAccumulation(input, cfg);
    expect(r.redFlags.some((f) => f.includes('lower lows'))).toBe(true);
    expect(r.status).toBe('none');
  });

  it('sharp distribution: sell-count spike (>=4x) reversing an earlier buying window -> none', () => {
    const buys = [50, 52, 55, 58, 60, 63, 65, 68, 70, 60, 58, 55, 50]; // recent-4 modest, avg 55.75
    const sells = [30, 29, 28, 27, 26, 25, 24, 23, 22, 120, 125, 130, 135]; // earlierAvg~25.6, recentAvg~127.5 (>=4x)
    const input = baseline({ buys, sells });
    const r = detectAccumulation(input, cfg);
    expect(r.redFlags.some((f) => f.includes('distribution'))).toBe(true);
    expect(r.status).toBe('none');
  });

  it('red flags do not suppress the reported conditions -- everything is still computed', () => {
    const input = baseline({ top10: [20, 10, 5] });
    const r = detectAccumulation(input, cfg);
    expect(r.status).toBe('none');
    expect(r.metCount).toBe(5); // topWallets flips unmet (drop 15 > tolerance 2); others stay met
    expect(r.conditions.price.met).toBe(true);
    expect(r.conditions.holders.met).toBe(true);
  });
});

describe('detectAccumulation: null tracked wallet data', () => {
  it('topWallets stays MET via top10 stability but is never strong when tracked is null', () => {
    const input = baseline({ tracked: null });
    const r = detectAccumulation(input, cfg);
    expect(r.conditions.topWallets.met).toBe(true);
    expect(r.conditions.topWallets.strong).toBe(false);
    // Still enough other strong conditions (price/holders/buyers/netBuy/liquidity) to reach high_confidence.
    expect(r.status).toBe('high_confidence');
  });
});

describe('detectAccumulation: insufficient data (never guessed)', () => {
  it('empty top10 history -> topWallets insufficient, met:false, downgrades status accordingly', () => {
    const input = baseline({ top10: [], top10Offsets: [] });
    const r = detectAccumulation(input, cfg);
    expect(r.conditions.topWallets.met).toBe(false);
    expect(r.conditions.topWallets.detail).toBe('insufficient data');
    expect(r.metCount).toBe(5);
    expect(r.status).toBe('watch');
  });

  it('0% holder growth (real, measured) reads differently from too-few holder samples', () => {
    const zeroGrowth = detectAccumulation(baseline({ holders: [1000, 1000, 1000, 1000] }), cfg);
    expect(zeroGrowth.conditions.holders.detail).not.toBe('insufficient data');

    const tooFewSamples = detectAccumulation(
      baseline({ holders: [1000, 1000], holderOffsets: [-8, 0] }),
      cfg,
    );
    expect(tooFewSamples.conditions.holders.detail).toBe('insufficient data');
  });
});
