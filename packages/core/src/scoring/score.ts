import { tierScore, ageScore, type ScoringConfig, type SubScoreKey } from './config.js';
import type { GateResult } from './gates.js';

export interface ScoreSnapshotInput {
  mcap: number | null;
  liquidityUsd: number | null;
  volume24h: number | null;
}

export interface WalletAggInput {
  trackedHolders: number;
  netInflowSol24h: number;
}

export interface ScoreInput {
  snapshot: ScoreSnapshotInput;
  ageHours: number | null;
  gate: GateResult;
  narrativeScore: number | null;
  walletAgg?: WalletAggInput | null;
}

export interface ScoreResult {
  conviction: number;
  subScores: Partial<Record<SubScoreKey, number>>;
  availability: Record<SubScoreKey, boolean>;
  completeness: { active: number; total: number; pending: SubScoreKey[] };
  marketMultiplier: number;
  gates: GateResult['gates'];
  hardFail: boolean;
  configVersion: string;
}

const ALL_KEYS: SubScoreKey[] = ['scan', 'structure', 'narrative', 'onchain', 'community'];

export function scanScore(s: ScoreSnapshotInput, ageHours: number | null, cfg: ScoringConfig): number | null {
  const comps: number[] = [];
  if (s.mcap != null && s.mcap > 0 && s.volume24h != null) {
    comps.push(tierScore(s.volume24h / s.mcap, cfg.scan.volMcapTiers));
  }
  if (s.liquidityUsd != null) {
    comps.push(tierScore(s.liquidityUsd, cfg.scan.liquidityTiers));
  }
  if (ageHours != null) {
    comps.push(ageScore(ageHours, cfg.scan.ageBands));
  }
  if (comps.length === 0) return null;
  return comps.reduce((a, b) => a + b, 0) / comps.length;
}

export function structureScore(s: ScoreSnapshotInput, cfg: ScoringConfig): number | null {
  if (s.liquidityUsd == null || s.mcap == null || s.mcap <= 0) return null;
  return tierScore(s.liquidityUsd / s.mcap, cfg.structure.liqMcapTiers);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Tracked-wallet onchain sub-score: mean of the trackedHolders tier and the
 * (non-negative) netInflowSol24h tier. null -- not 0 -- when there is nothing
 * to score from: no agg, no onchain tiers configured, or genuinely zero
 * activity (0 holders AND 0 net inflow), which is "no signal" rather than
 * "worst possible signal".
 */
export function onchainScore(agg: WalletAggInput | null | undefined, cfg: ScoringConfig): number | null {
  if (agg == null) return null;
  if (cfg.onchain == null) return null;
  if (agg.trackedHolders === 0 && agg.netInflowSol24h === 0) return null;
  const holdersComp = tierScore(agg.trackedHolders, cfg.onchain.holdersTiers);
  const inflowComp = tierScore(Math.max(0, agg.netInflowSol24h), cfg.onchain.inflowTiers);
  return (holdersComp + inflowComp) / 2;
}

export function computeScore(input: ScoreInput, cfg: ScoringConfig): ScoreResult {
  const hardFail = Object.values(input.gate.gates).includes('fail');

  const subScores: Partial<Record<SubScoreKey, number>> = {};
  const availability: Record<SubScoreKey, boolean> = {
    scan: false, structure: false, narrative: false, onchain: false, community: false,
  };

  if (cfg.available.scan) {
    const v = scanScore(input.snapshot, input.ageHours, cfg);
    if (v !== null) { subScores.scan = v; availability.scan = true; }
  }
  if (cfg.available.structure) {
    const v = structureScore(input.snapshot, cfg);
    if (v !== null) { subScores.structure = v; availability.structure = true; }
  }
  if (cfg.available.narrative && input.narrativeScore != null) {
    subScores.narrative = input.narrativeScore; availability.narrative = true;
  }
  if (cfg.available.onchain) {
    const v = onchainScore(input.walletAgg ?? null, cfg);
    if (v !== null) { subScores.onchain = v; availability.onchain = true; }
  }
  // community stays unavailable until its data source lands (cfg.available.community === false)

  const activeKeys = ALL_KEYS.filter((k) => availability[k]);
  const availableWeightSum = activeKeys.reduce((s, k) => s + cfg.weights[k], 0);

  let conviction = 0;
  if (!hardFail && availableWeightSum > 0) {
    const raw = activeKeys.reduce((s, k) => s + (subScores[k] as number) * cfg.weights[k], 0) / availableWeightSum;
    conviction = clamp(raw * cfg.marketMultiplier, 0, 100);
  }

  const pending = ALL_KEYS.filter((k) => !availability[k]);
  return {
    conviction,
    subScores,
    availability,
    completeness: { active: activeKeys.length, total: ALL_KEYS.length, pending },
    marketMultiplier: cfg.marketMultiplier,
    gates: input.gate.gates,
    hardFail,
    configVersion: cfg.version,
  };
}
