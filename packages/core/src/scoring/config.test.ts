import { describe, it, expect } from 'vitest';
import { DEFAULT_V1_CONFIG, tierScore, ageScore } from './config.js';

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
