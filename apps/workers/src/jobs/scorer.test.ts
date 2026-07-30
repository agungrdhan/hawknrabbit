import { describe, it, expect, vi } from 'vitest';
import { runScoringOnce } from './scorer.js';
import { DEFAULT_V1_CONFIG } from '@scanner/core';

vi.mock('@scanner/core', async (orig) => {
  const actual = await orig<typeof import('@scanner/core')>();
  return {
    ...actual,
    getActiveConfig: vi.fn(async () => actual.DEFAULT_V1_CONFIG),
    insertScore: vi.fn(async () => {}),
    scoringInput: vi.fn(async (ca: string) => {
      if (ca === 'MISSING') return null;
      if (ca === 'NOSAFETY') {
        return {
          ca, ageHours: 24, mcap: 1_000_000, liquidityUsd: 120_000, volume24h: 1_200_000,
          narrativeScore: null,
          lp: 'unknown', mint: 'unknown', freeze: 'unknown',
          honeypot: 'unknown', supplyConcentration: 'unknown',
          top10HolderPct: null, safetyPassed: null, failReasons: [],
        };
      }
      return {
        ca, ageHours: 24, mcap: 1_000_000, liquidityUsd: 120_000, volume24h: 1_200_000,
        narrativeScore: null,
        lp: 'unknown', mint: ca === 'FAILS' ? 'fail' : 'pass', freeze: 'pass',
        honeypot: 'unknown', supplyConcentration: 'pass',
        top10HolderPct: 10, safetyPassed: false, failReasons: ca === 'FAILS' ? ['mint authority not revoked'] : [],
      };
    }),
  };
});

describe('runScoringOnce', () => {
  it('scores tokens, counts gatedZero for hard-failed, skips missing', async () => {
    const res = await runScoringOnce(['GOOD', 'FAILS', 'MISSING']);
    expect(res.scored).toBe(2);     // GOOD + FAILS both produce a score row
    expect(res.gatedZero).toBe(1);  // FAILS -> conviction 0
    expect(res.errors).toBe(0);
  });

  it('scores a token with no safety row yet: all-unknown gates, no hardFail, conviction from available sub-scores', async () => {
    const { insertScore } = await import('@scanner/core');
    const res = await runScoringOnce(['NOSAFETY']);
    expect(res.scored).toBe(1);
    expect(res.gatedZero).toBe(0); // unknown gates must NOT zero or hard-fail
    expect(res.errors).toBe(0);
    const call = vi.mocked(insertScore).mock.calls.at(-1)!;
    const persisted = call[2];
    expect(Object.values(persisted.gates)).toEqual(['unknown', 'unknown', 'unknown', 'unknown', 'unknown']);
    expect(persisted.hardFail).toBe(false);
    expect(persisted.conviction).toBeGreaterThan(0);
  });
});
