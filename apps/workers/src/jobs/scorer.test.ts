import { describe, it, expect, vi } from 'vitest';
import { runScoringOnce } from './scorer.js';
import { DEFAULT_V1_CONFIG, DEFAULT_V2_CONFIG } from '@scanner/core';

vi.mock('@scanner/core', async (orig) => {
  const actual = await orig<typeof import('@scanner/core')>();
  return {
    ...actual,
    getActiveConfig: vi.fn(async () => actual.DEFAULT_V1_CONFIG),
    insertScore: vi.fn(async () => {}),
    walletTokenAggregates: vi.fn(async (cas: string[]) => {
      const m = new Map();
      if (cas.includes('GOOD')) {
        m.set('GOOD', { tokenCa: 'GOOD', trackedHolders: 3, netInflowSol24h: 5 });
      }
      return m;
    }),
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

  it('fetches wallet aggregates once per run and feeds the per-CA agg into the onchain sub-score', async () => {
    const { getActiveConfig, insertScore, walletTokenAggregates } = await import('@scanner/core');
    vi.mocked(getActiveConfig).mockResolvedValueOnce(DEFAULT_V2_CONFIG);
    vi.mocked(walletTokenAggregates).mockClear();

    const res = await runScoringOnce(['GOOD']);

    expect(res.scored).toBe(1);
    expect(res.errors).toBe(0);
    expect(walletTokenAggregates).toHaveBeenCalledTimes(1); // once per run, not per-CA
    expect(walletTokenAggregates).toHaveBeenCalledWith(['GOOD']);

    const call = vi.mocked(insertScore).mock.calls.at(-1)!;
    const persisted = call[2];
    expect(persisted.availability.onchain).toBe(true);
    expect(persisted.subScores.onchain).toBe(70); // 3 holders -> 80, 5 SOL inflow -> 60, mean 70
  });
});
