import { describe, it, expect } from 'vitest';
import { DEFAULT_V1_CONFIG, DEFAULT_V2_CONFIG, DEFAULT_V3_CONFIG, tierScore, ageScore } from './config.js';

describe('config invariants', () => {
  it('DEFAULT_V1_CONFIG weights sum to 90 (five sub-scores; market is a separate multiplier)', () => {
    const w = DEFAULT_V1_CONFIG.weights;
    expect(w.scan + w.structure + w.narrative + w.onchain + w.community).toBe(90);
  });
  it('marks scan/structure/narrative available and onchain/community unavailable in v1', () => {
    expect(DEFAULT_V1_CONFIG.available).toEqual({
      scan: true, structure: true, narrative: true, onchain: false, community: false,
    });
  });
  it('market multiplier is neutral (1.0) in v1', () => {
    expect(DEFAULT_V1_CONFIG.marketMultiplier).toBe(1);
  });
});

describe('DEFAULT_V2_CONFIG invariants', () => {
  it('is version v2', () => {
    expect(DEFAULT_V2_CONFIG.version).toBe('v2');
  });
  it('keeps the same weights and scan/structure tier data as v1', () => {
    expect(DEFAULT_V2_CONFIG.weights).toEqual(DEFAULT_V1_CONFIG.weights);
    expect(DEFAULT_V2_CONFIG.scan).toEqual(DEFAULT_V1_CONFIG.scan);
    expect(DEFAULT_V2_CONFIG.structure).toEqual(DEFAULT_V1_CONFIG.structure);
    expect(DEFAULT_V2_CONFIG.marketMultiplier).toBe(DEFAULT_V1_CONFIG.marketMultiplier);
  });
  it('marks onchain available (scan/structure/narrative untouched)', () => {
    expect(DEFAULT_V2_CONFIG.available).toEqual({
      scan: true, structure: true, narrative: true, onchain: true, community: false,
    });
  });
  it('ships holders/inflow tiers, strictly descending by min', () => {
    const desc = (t: { min: number }[]) => t.every((x, i) => i === 0 || t[i - 1]!.min > x.min);
    expect(DEFAULT_V2_CONFIG.onchain).toBeDefined();
    expect(desc(DEFAULT_V2_CONFIG.onchain!.holdersTiers)).toBe(true);
    expect(desc(DEFAULT_V2_CONFIG.onchain!.inflowTiers)).toBe(true);
    expect(tierScore(5, DEFAULT_V2_CONFIG.onchain!.holdersTiers)).toBe(100);
    expect(tierScore(0, DEFAULT_V2_CONFIG.onchain!.holdersTiers)).toBe(0);
    expect(tierScore(50, DEFAULT_V2_CONFIG.onchain!.inflowTiers)).toBe(100);
    expect(tierScore(0, DEFAULT_V2_CONFIG.onchain!.inflowTiers)).toBe(20);
  });
  it('ships alert defaults', () => {
    expect(DEFAULT_V2_CONFIG.alerts).toEqual({
      convergenceWallets: 3, convergenceWindowH: 6, momentumDelta: 20, momentumWindowH: 6,
    });
  });
  it('v1 config has no onchain/alerts fields but still satisfies the ScoringConfig type', () => {
    expect(DEFAULT_V1_CONFIG.onchain).toBeUndefined();
    expect(DEFAULT_V1_CONFIG.alerts).toBeUndefined();
  });
});

describe('DEFAULT_V3_CONFIG invariants', () => {
  it('is version v3', () => {
    expect(DEFAULT_V3_CONFIG.version).toBe('v3');
  });
  it('keeps weights, scan/structure/onchain data and alert defaults unchanged from v2', () => {
    expect(DEFAULT_V3_CONFIG.weights).toEqual(DEFAULT_V2_CONFIG.weights);
    expect(DEFAULT_V3_CONFIG.scan).toEqual(DEFAULT_V2_CONFIG.scan);
    expect(DEFAULT_V3_CONFIG.structure).toEqual(DEFAULT_V2_CONFIG.structure);
    expect(DEFAULT_V3_CONFIG.onchain).toEqual(DEFAULT_V2_CONFIG.onchain);
    expect(DEFAULT_V3_CONFIG.available).toEqual(DEFAULT_V2_CONFIG.available);
    expect(DEFAULT_V3_CONFIG.marketMultiplier).toBe(DEFAULT_V2_CONFIG.marketMultiplier);
    expect(DEFAULT_V3_CONFIG.alerts).toEqual(DEFAULT_V2_CONFIG.alerts);
  });
  it('ships the accumulation detector thresholds block with the plan-specified defaults', () => {
    expect(DEFAULT_V3_CONFIG.accumulation).toEqual({
      windowH: 24, recentSubWindowH: 6,
      minSamples: { price: 12, holders: 4, recent: 3 },
      dumpDrawdownPct: 25, maxStrongDrawdownPct: 65, consolidationBandPct: 12,
      minHolderGrowthPct: 2, strongHolderGrowthPct: 5,
      strongBuysGrowthPct: 50,
      strongBuySellRatio: 1.5,
      topSellTolerancePct: 2, topDumpPct: 5,
      liqStabilityPct: 15, liqPullPct: 25,
      washVolumeMult: 4, washHolderGrowthPct: 0.5,
      distributionSellMult: 4, extremeTop10Pct: 30,
      minAccumClips: 3,
      sampler: { capPerCycle: 15, intervalMin: 60, mcapMin: 300_000, mcapMax: 5_000_000 },
    });
  });
  it('still stays v3 (no version bump) -- new fields refresh via seed onConflictDoUpdate at next startup', () => {
    expect(DEFAULT_V3_CONFIG.version).toBe('v3');
  });
});

describe('tierScore', () => {
  const tiers = [{ min: 1, score: 100 }, { min: 0.5, score: 80 }, { min: 0, score: 20 }];
  it('returns the first tier whose min the value meets (descending)', () => {
    expect(tierScore(1.2, tiers)).toBe(100);
    expect(tierScore(0.7, tiers)).toBe(80);
    expect(tierScore(0.1, tiers)).toBe(20);
  });
});

describe('ageScore', () => {
  const bands = [{ maxHours: 1, score: 30 }, { maxHours: 72, score: 100 }, { maxHours: null, score: 40 }];
  it('picks the first band whose maxHours the age fits (null = catch-all)', () => {
    expect(ageScore(0.5, bands)).toBe(30);
    expect(ageScore(24, bands)).toBe(100);
    expect(ageScore(1000, bands)).toBe(40);
  });
});

describe('DEFAULT_V1_CONFIG shipped tier/age data', () => {
  const c = DEFAULT_V1_CONFIG;
  it('scores every volMcap tier boundary', () => {
    expect(tierScore(1.0, c.scan.volMcapTiers)).toBe(100);
    expect(tierScore(0.5, c.scan.volMcapTiers)).toBe(80);
    expect(tierScore(0.2, c.scan.volMcapTiers)).toBe(60);
    expect(tierScore(0.05, c.scan.volMcapTiers)).toBe(40);
    expect(tierScore(0, c.scan.volMcapTiers)).toBe(20);
  });
  it('scores liquidity + structure tier boundaries', () => {
    expect(tierScore(100_000, c.scan.liquidityTiers)).toBe(100);
    expect(tierScore(10_000, c.scan.liquidityTiers)).toBe(40);
    expect(tierScore(0.2, c.structure.liqMcapTiers)).toBe(100);
    expect(tierScore(0.02, c.structure.liqMcapTiers)).toBe(40);
  });
  it('scores shipped age bands', () => {
    expect(ageScore(0.5, c.scan.ageBands)).toBe(30);
    expect(ageScore(72, c.scan.ageBands)).toBe(100);
    expect(ageScore(720, c.scan.ageBands)).toBe(70);
    expect(ageScore(1000, c.scan.ageBands)).toBe(40);
  });
  it('tier arrays are strictly descending by min; ageBands end in a null catch-all', () => {
    const desc = (t: { min: number }[]) => t.every((x, i) => i === 0 || t[i - 1]!.min > x.min);
    expect(desc(c.scan.volMcapTiers)).toBe(true);
    expect(desc(c.scan.liquidityTiers)).toBe(true);
    expect(desc(c.structure.liqMcapTiers)).toBe(true);
    const b = c.scan.ageBands;
    for (let i = 0; i < b.length - 1; i++) expect(b[i]!.maxHours).not.toBeNull();
    expect(b[b.length - 1]!.maxHours).toBeNull();
  });
});
