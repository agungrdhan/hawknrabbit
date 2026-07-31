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

/** Load the active config row; fall back to DEFAULT_V2_CONFIG. Cached per process. */
export async function getActiveConfig(): Promise<ScoringConfig> {
  if (cached) return cached;
  const rows = await getDb().select().from(configVersions).where(eq(configVersions.active, true)).limit(1);
  cached = (rows[0]?.weightsThresholds as ScoringConfig | undefined) ?? DEFAULT_V2_CONFIG;
  return cached;
}

/** Test-only: reset the process cache. */
export function __resetConfigCache(): void { cached = null; }
