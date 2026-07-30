import { describe, it, expect, vi } from 'vitest';
import { runScoringOnce } from './scorer.js';
import { DEFAULT_V1_CONFIG } from '@scanner/core';

vi.mock('@scanner/core', async (orig) => {
  const actual = await orig<typeof import('@scanner/core')>();
  return {
    ...actual,
    getActiveConfig: vi.fn(async () => actual.DEFAULT_V1_CONFIG),
    insertScore: vi.fn(async () => {}),
    scoringInput: vi.fn(async (ca: string) =>
      ca === 'MISSING'
        ? null
        : {
            ca, ageHours: 24, mcap: 1_000_000, liquidityUsd: 120_000, volume24h: 1_200_000,
            narrativeScore: null,
            lp: 'unknown', mint: ca === 'FAILS' ? 'fail' : 'pass', freeze: 'pass',
            honeypot: 'unknown', supplyConcentration: 'pass',
            top10HolderPct: 10, safetyPassed: false, failReasons: ca === 'FAILS' ? ['mint authority not revoked'] : [],
          },
    ),
  };
});

describe('runScoringOnce', () => {
  it('scores tokens, counts gatedZero for hard-failed, skips missing', async () => {
    const res = await runScoringOnce(['GOOD', 'FAILS', 'MISSING']);
    expect(res.scored).toBe(2);     // GOOD + FAILS both produce a score row
    expect(res.gatedZero).toBe(1);  // FAILS -> conviction 0
    expect(res.errors).toBe(0);
  });
});
