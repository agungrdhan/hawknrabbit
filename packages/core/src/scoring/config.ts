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
