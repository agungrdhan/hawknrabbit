import { describe, it, expect } from 'vitest';
import { evaluatePostDump } from './postdump.js';
import { DEFAULT_POSTDUMP_CONFIG, DEFAULT_POSTDUMP_CONFIG_V6 } from './config.js';

const cfg = DEFAULT_POSTDUMP_CONFIG;
// 98 hourly closes: 50h of high prices (10) then a dump to ~0.8 with rising lows above MAs…
// build helpers per case instead of one god-fixture.
const gmgnGood = {
  ts: new Date(), topHoldersPct: 15, bundlerPct: 20, phishingPct: 10, insidersPct: 0,
  holders: 1000, freshWallets: null, bundledWallets: null,
  devPct: 0, snipersPct: 30, rugPct: 20, totalFeesSol: 80, athMcap: 1_000_000,
};
function mkInput(over: Partial<{ series: any; latest: any; birdeyeHolders: number | null; liquidityUsd: number | null }> = {}) {
  return {
    series: {
      hourlyPrices: [], currentMcap: 75_000, observedAthMcap: 900_000,
      vol24Now: 50_000, vol24Prev: 30_000,
      ...(over.series ?? {}),
    },
    latest: 'latest' in over ? over.latest : gmgnGood,
    // Presence checks (not `??`) so an explicit `null` override (e.g. { liquidityUsd: null })
    // isn't swallowed back into the default -- `??` can't distinguish "absent" from "explicit null".
    birdeyeHolders: ('birdeyeHolders' in over ? over.birdeyeHolders : null) as number | null,
    liquidityUsd: ('liquidityUsd' in over ? over.liquidityUsd : 30_000) as number | null,
  };
}

describe('athRef fallback order', () => {
  it('gmgn athMcap wins over observed; detail names the source', () => {
    const r = evaluatePostDump(mkInput(), cfg);
    expect(r.athRef).toEqual({ source: 'gmgn', mcap: 1_000_000 });
    expect(r.criteria.ath.detail).toMatch(/gmgn/i);
  });
  it('observed when gmgn null; unchecked when both null', () => {
    const r = evaluatePostDump(mkInput({ latest: { ...gmgnGood, athMcap: null } }), cfg);
    expect(r.athRef).toEqual({ source: 'observed', mcap: 900_000 });
    const r2 = evaluatePostDump(mkInput({ latest: { ...gmgnGood, athMcap: null }, series: { observedAthMcap: null } }), cfg);
    expect(r2.criteria.ath.status).toBe('unchecked');
    expect(r2.criteria.drawdown.status).toBe('unchecked');
  });
});

describe('drawdown band — INCLUSIVE at both edges', () => {
  // athRef = 1_000_000 (gmgn); drawdown = 1 - currentMcap/1_000_000
  const at = (mcap: number) => evaluatePostDump(mkInput({ series: { currentMcap: mcap } }), cfg).criteria.drawdown.status;
  it('exactly 90% (mcap 100_000) -> met; exactly 95% (50_000) -> met', () => {
    expect(at(100_000)).toBe('met');
    expect(at(50_000)).toBe('met');
  });
  it('89.9% -> violated (not dumped enough); 95.1% -> violated (dead)', () => {
    expect(at(101_000)).toBe('violated');
    expect(at(49_000)).toBe('violated');
  });
  it('no current mcap -> unchecked', () => {
    expect(at(null as unknown as number)).toBe('unchecked');
  });
});

// Proves the band is config-driven end to end (not hardcoded in the engine): the v6
// postdump block (drawdownMinPct: 80, drawdownMaxPct: 85) shifts what the engine reports
// met/violated for the exact same inputs the 90-95 suite above uses.
describe('drawdown band — config-driven (v6: 80-85 inclusive)', () => {
  const atV6 = (mcap: number) =>
    evaluatePostDump(mkInput({ series: { currentMcap: mcap } }), DEFAULT_POSTDUMP_CONFIG_V6).criteria.drawdown.status;
  it('exactly 80% (mcap 200_000) -> met; exactly 85% (150_000) -> met', () => {
    expect(atV6(200_000)).toBe('met');
    expect(atV6(150_000)).toBe('met');
  });
  it('79% (210_000) -> violated; 86% (140_000) -> violated', () => {
    expect(atV6(210_000)).toBe('violated');
    expect(atV6(140_000)).toBe('violated');
  });
});

describe('exact-zero criteria', () => {
  it('dev 0 -> met; dev 0.1 -> violated; dev null -> unchecked', () => {
    expect(evaluatePostDump(mkInput(), cfg).criteria.dev.status).toBe('met');
    expect(evaluatePostDump(mkInput({ latest: { ...gmgnGood, devPct: 0.1 } }), cfg).criteria.dev.status).toBe('violated');
    expect(evaluatePostDump(mkInput({ latest: { ...gmgnGood, devPct: null } }), cfg).criteria.dev.status).toBe('unchecked');
  });
});

describe('strict thresholds', () => {
  it('top10 exactly 20 -> violated; holders exactly 850 -> violated; fees exactly 50 -> violated', () => {
    expect(evaluatePostDump(mkInput({ latest: { ...gmgnGood, topHoldersPct: 20 } }), cfg).criteria.top10.status).toBe('violated');
    expect(evaluatePostDump(mkInput({ latest: { ...gmgnGood, holders: 850 } }), cfg).criteria.holders.status).toBe('violated');
    expect(evaluatePostDump(mkInput({ latest: { ...gmgnGood, totalFeesSol: 50 } }), cfg).criteria.fees.status).toBe('violated');
  });
  it('holders falls back to birdeye when gmgn null', () => {
    const r = evaluatePostDump(mkInput({ latest: { ...gmgnGood, holders: null }, birdeyeHolders: 900 }), cfg);
    expect(r.criteria.holders.status).toBe('met');
  });
});

describe('market-strict vs history-lenient', () => {
  it('liquidity null -> violated -> verdict fail even with everything else null', () => {
    const r = evaluatePostDump(mkInput({ latest: null, liquidityUsd: null }), cfg);
    expect(r.criteria.liquidity.status).toBe('violated');
    expect(r.verdict).toBe('fail');
  });
  it('volume2d: both points -> sum compared (50k+30k=80k > 70k met); prev missing -> unchecked; now missing -> violated', () => {
    expect(evaluatePostDump(mkInput(), cfg).criteria.volume2d.status).toBe('met');
    expect(evaluatePostDump(mkInput({ series: { vol24Prev: null } }), cfg).criteria.volume2d.status).toBe('unchecked');
    expect(evaluatePostDump(mkInput({ series: { vol24Now: null } }), cfg).criteria.volume2d.status).toBe('violated');
  });
});

describe('price structure delegates to priceStructure helpers', () => {
  it('too few price points -> higherLow AND maStructure unchecked', () => {
    const r = evaluatePostDump(mkInput({ series: { hourlyPrices: [1, 2, 3] } }), cfg);
    expect(r.criteria.higherLow.status).toBe('unchecked');
    expect(r.criteria.maStructure.status).toBe('unchecked');
  });
  it('rising 98h series -> both met (share 100 >= 80)', () => {
    const rising = Array.from({ length: 98 }, (_, i) => 1 + i * 0.01 + (i % 7 === 3 ? -0.02 : 0)); // rising with dips = higher lows
    const r = evaluatePostDump(mkInput({ series: { hourlyPrices: rising } }), cfg);
    expect(r.criteria.higherLow.status).toBe('met');
    expect(r.criteria.maStructure.status).toBe('met');
  });
});

// C1 (user-ratified, whole-branch fix): higherLow is now a "mostly rising lows" SHARE
// threshold (default 60%), not an all-minima-strictly-rising veto -- the strict check
// passed 0/36 live tokens. `hasHigherLows`/`hasLowerLows` themselves are untouched (the
// accumulation detector's suite is the guard that they didn't change).
describe('higherLow: rising-lows SHARE threshold (>= inclusive), not a strict veto', () => {
  // Peaks all at 10 (never counted as minima); valleys form the minima sequence.
  // Trailing strictly-decreasing runs pad length to minPricePoints without adding
  // spurious minima (a flat/rising pad would create false <= 'minima' at the plateau).
  it('minima [1,2,1.5,2.5,2,3] -> share exactly 60% -> met (>= is inclusive)', () => {
    const prices = [10, 1, 10, 2, 10, 1.5, 10, 2.5, 10, 2, 10, 3, 10];
    const r = evaluatePostDump(mkInput({ series: { hourlyPrices: prices } }), cfg);
    expect(r.criteria.higherLow.status).toBe('met');
    expect(r.criteria.higherLow.detail).toMatch(/60%/);
  });
  it('minima [3,1,2] -> share 50% -> violated', () => {
    const prices = [10, 3, 10, 1, 10, 2, 10, 9, 8, 7, 6, 5];
    const r = evaluatePostDump(mkInput({ series: { hourlyPrices: prices } }), cfg);
    expect(r.criteria.higherLow.status).toBe('violated');
    expect(r.criteria.higherLow.detail).toMatch(/50%/);
  });
  it('strictly increasing series (< 2 minima) -> unchecked, not a guess', () => {
    const prices = Array.from({ length: 12 }, (_, i) => i + 1);
    const r = evaluatePostDump(mkInput({ series: { hourlyPrices: prices } }), cfg);
    expect(r.criteria.higherLow.status).toBe('unchecked');
    expect(r.criteria.higherLow.detail).toMatch(/too few lows to judge/);
  });
});

describe('verdict composition', () => {
  it('all 15 met -> pass (construct the full happy path)', () => {
    const rising = Array.from({ length: 98 }, (_, i) => 1 + i * 0.01 + (i % 7 === 3 ? -0.02 : 0));
    const r = evaluatePostDump(mkInput({ series: { hourlyPrices: rising, currentMcap: 80_000 } }), cfg);
    expect(r.verdict).toBe('pass');
  });
  it('gmgn all-null + market fine -> unchecked, never pass/fail', () => {
    const r = evaluatePostDump(mkInput({ latest: null }), cfg);
    expect(r.verdict).toBe('unchecked');
  });
});
