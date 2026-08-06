import { getDb } from '../db/client.js';
import { configVersions } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { DEFAULT_ALERT_CONFIG, type AlertConfig } from '../alerts/evaluators.js';

export type SubScoreKey = 'scan' | 'structure' | 'narrative' | 'onchain' | 'community';

export interface Tier { min: number; score: number }
export interface AgeBand { maxHours: number | null; score: number }

export interface ScoringConfig {
  version: string;
  weights: Record<SubScoreKey, number>;
  available: Record<SubScoreKey, boolean>;
  marketMultiplier: number;
  scan: {
    volMcapTiers: Tier[];
    liquidityTiers: Tier[];
    ageBands: AgeBand[];
  };
  structure: {
    liqMcapTiers: Tier[];
  };
  // Optional so the stored v1 jsonb row (which predates these fields) still
  // satisfies the type -- only v2+ configs populate them.
  onchain?: {
    holdersTiers: Tier[];
    inflowTiers: Tier[];
  };
  alerts?: AlertConfig;
  // v3+: pure accumulation-detector thresholds (packages/core/src/scoring/accumulation.ts).
  // Optional for the same reason as `onchain` -- stored v1/v2 rows predate this field.
  accumulation?: AccumulationConfig;
  // v4+: pure quality-criteria thresholds (packages/core/src/scoring/quality.ts).
  // Optional for the same reason as `onchain`/`accumulation` -- stored v1/v2/v3 rows predate this field.
  quality?: QualityConfig;
  // v5+: pure post-dump-entity thresholds (packages/core/src/scoring/postdump.ts).
  // Optional for the same reason as `onchain`/`accumulation`/`quality` -- stored v1..v4 rows predate this field.
  postdump?: PostDumpConfig;
}

/** Config slice consumed by `evaluateQuality` (see scoring/quality.ts) and the
 *  gmgn-stats fetch tier. Every threshold the quality engine compares against lives
 *  here -- zero magic numbers in the evaluation logic itself. */
export interface QualityConfig {
  top10Pct: number; bundlerPct: number; phishingPct: number; insidersPct: number;
  minHolders: number; minFreshWallets: number; minBundledWallets: number; ratioFlagPct: number;
  minLiquidityUsd: number; minVolume24h: number; minTxns24h: number;
  gmgn: { capPerCycle: number; intervalMin: number; paceMs: number; tripThreshold: number; cooldownMin: number };
}

/** Config slice consumed by `detectAccumulation` (see scoring/accumulation.ts) and the
 *  holder-sampler tier. Every threshold the detector compares against lives here --
 *  zero magic numbers in the detection logic itself. */
export interface AccumulationConfig {
  windowH: number;
  recentSubWindowH: number;
  minSamples: { price: number; holders: number; recent: number };
  dumpDrawdownPct: number;
  maxStrongDrawdownPct: number;
  consolidationBandPct: number;
  minHolderGrowthPct: number;
  strongHolderGrowthPct: number;
  strongBuysGrowthPct: number;
  strongBuySellRatio: number;
  topSellTolerancePct: number;
  topDumpPct: number;
  liqStabilityPct: number;
  liqPullPct: number;
  washVolumeMult: number;
  washHolderGrowthPct: number;
  distributionSellMult: number;
  extremeTop10Pct: number;
  minAccumClips: number;
  sampler: { capPerCycle: number; intervalMin: number; mcapMin: number; mcapMax: number };
}

/** Config slice consumed by `evaluatePostDump` (see scoring/postdump.ts) and the
 *  post-dump-entity detector tier. Every threshold the engine compares against lives
 *  here -- zero magic numbers in the evaluation logic itself. */
export interface PostDumpConfig {
  minAthMcap: number; drawdownMinPct: number; drawdownMaxPct: number;
  top10Pct: number; devPct: number; insidersPct: number; snipersPct: number;
  minHolders: number; rugPct: number; phishingPct: number; bundlerPct: number;
  minTotalFeesSol: number; minLiquidityUsd: number; minVolume2dUsd: number;
  maSharePct: number; maShortH: number; maLongH: number; windowH: number; minPricePoints: number;
  // Share (%) of consecutive local-minima pairs that must rise for the higherLow criterion
  // to read "met" -- replaces an earlier all-minima-strictly-rising check that passed 0/36
  // live tokens (M4 whole-branch fix, user-ratified: price is dynamic, "mostly" rising is
  // the honest bar).
  higherLowSharePct: number;
  detector: { capPerCycle: number; intervalMin: number };
}

export const DEFAULT_V1_CONFIG: ScoringConfig = {
  version: 'v1',
  weights: { scan: 15, structure: 15, narrative: 15, onchain: 35, community: 10 },
  available: { scan: true, structure: true, narrative: true, onchain: false, community: false },
  marketMultiplier: 1,
  scan: {
    volMcapTiers: [
      { min: 1.0, score: 100 }, { min: 0.5, score: 80 }, { min: 0.2, score: 60 },
      { min: 0.05, score: 40 }, { min: 0, score: 20 },
    ],
    liquidityTiers: [
      { min: 100_000, score: 100 }, { min: 50_000, score: 80 }, { min: 20_000, score: 60 },
      { min: 10_000, score: 40 }, { min: 0, score: 20 },
    ],
    ageBands: [
      { maxHours: 1, score: 30 },      // too new = risky
      { maxHours: 72, score: 100 },    // sweet spot 1h–3d
      { maxHours: 720, score: 70 },    // up to ~30d
      { maxHours: null, score: 40 },   // older
    ],
  },
  structure: {
    liqMcapTiers: [
      { min: 0.2, score: 100 }, { min: 0.1, score: 80 }, { min: 0.05, score: 60 },
      { min: 0.02, score: 40 }, { min: 0, score: 20 },
    ],
  },
};

export const DEFAULT_V2_CONFIG: ScoringConfig = {
  ...DEFAULT_V1_CONFIG,
  version: 'v2',
  available: { ...DEFAULT_V1_CONFIG.available, onchain: true },
  onchain: {
    holdersTiers: [
      { min: 5, score: 100 }, { min: 3, score: 80 }, { min: 2, score: 60 },
      { min: 1, score: 40 }, { min: 0, score: 0 },
    ],
    inflowTiers: [
      { min: 50, score: 100 }, { min: 10, score: 80 }, { min: 3, score: 60 },
      { min: 0.5, score: 40 }, { min: 0, score: 20 },
    ],
  },
  alerts: DEFAULT_ALERT_CONFIG,
};

export const DEFAULT_ACCUMULATION_CONFIG: AccumulationConfig = {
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
};

export const DEFAULT_V3_CONFIG: ScoringConfig = {
  ...DEFAULT_V2_CONFIG,
  version: 'v3',
  accumulation: DEFAULT_ACCUMULATION_CONFIG,
};

export const DEFAULT_QUALITY_CONFIG: QualityConfig = {
  top10Pct: 15, bundlerPct: 30, phishingPct: 30, insidersPct: 5,
  minHolders: 500, minFreshWallets: 100, minBundledWallets: 100, ratioFlagPct: 40,
  minLiquidityUsd: 20_000, minVolume24h: 100_000, minTxns24h: 1500,
  gmgn: { capPerCycle: 20, intervalMin: 10, paceMs: 1500, tripThreshold: 5, cooldownMin: 30 },
};

export const DEFAULT_V4_CONFIG: ScoringConfig = {
  ...DEFAULT_V3_CONFIG,
  version: 'v4',
  quality: DEFAULT_QUALITY_CONFIG,
};

export const DEFAULT_POSTDUMP_CONFIG: PostDumpConfig = {
  minAthMcap: 750_000, drawdownMinPct: 90, drawdownMaxPct: 95,
  top10Pct: 20, devPct: 0, insidersPct: 0, snipersPct: 45,
  minHolders: 850, rugPct: 50, phishingPct: 25, bundlerPct: 25,
  minTotalFeesSol: 50, minLiquidityUsd: 20_000, minVolume2dUsd: 70_000,
  maSharePct: 80, maShortH: 20, maLongH: 50, windowH: 48, minPricePoints: 12,
  higherLowSharePct: 60,
  detector: { capPerCycle: 100, intervalMin: 10 },
};

export const DEFAULT_V5_CONFIG: ScoringConfig = {
  ...DEFAULT_V4_CONFIG, version: 'v5', postdump: DEFAULT_POSTDUMP_CONFIG,
};

// v6: post-dump drawdown band narrows from 90-95% to 80-85% (inclusive both edges).
// DEFAULT_POSTDUMP_CONFIG itself stays 90/95 -- it's v5's stored jsonb baseline -- so this
// spreads it with the two overrides rather than mutating the shared default.
export const DEFAULT_POSTDUMP_CONFIG_V6: PostDumpConfig = {
  ...DEFAULT_POSTDUMP_CONFIG, drawdownMinPct: 80, drawdownMaxPct: 85,
};

export const DEFAULT_V6_CONFIG: ScoringConfig = {
  ...DEFAULT_V5_CONFIG, version: 'v6', postdump: DEFAULT_POSTDUMP_CONFIG_V6,
};

/** First tier (descending by min) whose min the value meets; 0 if none. */
export function tierScore(value: number, tiers: Tier[]): number {
  for (const t of tiers) if (value >= t.min) return t.score;
  return 0;
}

/** First band whose maxHours the age fits; `maxHours: null` is the catch-all. */
export function ageScore(ageHours: number, bands: AgeBand[]): number {
  for (const b of bands) if (b.maxHours === null || ageHours <= b.maxHours) return b.score;
  return 0;
}

let cached: ScoringConfig | null = null;

/** Load the active config row; fall back to DEFAULT_V6_CONFIG. Cached per process. */
export async function getActiveConfig(): Promise<ScoringConfig> {
  if (cached) return cached;
  const rows = await getDb().select().from(configVersions).where(eq(configVersions.active, true)).limit(1);
  cached = (rows[0]?.weightsThresholds as ScoringConfig | undefined) ?? DEFAULT_V6_CONFIG;
  return cached;
}

/** Test-only: reset the process cache. */
export function __resetConfigCache(): void { cached = null; }
