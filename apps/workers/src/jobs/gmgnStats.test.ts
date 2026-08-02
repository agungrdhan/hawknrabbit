import { describe, it, expect, vi } from 'vitest';
import { runGmgnStatsOnce } from './gmgnStats.js';
import { markGmgnAttempts, insertWalletStats } from '@scanner/core';

vi.mock('@scanner/core', async (orig) => {
  const actual = await orig<typeof import('@scanner/core')>();
  return {
    ...actual,
    gmgnStatsTargets: vi.fn(async () => ['CA1', 'CA2', 'CA3']),
    markGmgnAttempts: vi.fn(async () => {}),
    insertWalletStats: vi.fn(async () => {}),
    storeRaw: vi.fn(async () => {}),
  };
});

const okStats = { topHoldersPct: 10, bundlerPct: 5, phishingPct: 1, insidersPct: 0, holders: 900, freshWallets: 150, bundledWallets: 120, raw: {} };

function fakeAdapter(results: Array<{ status: string; data?: unknown; reason?: string }>) {
  let i = 0;
  return { fetchTokenStats: vi.fn(async () => results[Math.min(i++, results.length - 1)]) } as any;
}

describe('runGmgnStatsOnce', () => {
  it('stamps attempts up front for the whole batch, persists ok results, counts stale/errors', async () => {
    const gmgn = fakeAdapter([
      { status: 'ok', data: okStats },
      { status: 'stale', reason: 'circuit' },
      { status: 'error', reason: 'gmgn HTTP 403' },
    ]);
    const r = await runGmgnStatsOnce(gmgn, { capPerCycle: 3, paceMs: 0 });
    expect(vi.mocked(markGmgnAttempts)).toHaveBeenCalledWith(['CA1', 'CA2', 'CA3']);
    expect(vi.mocked(insertWalletStats)).toHaveBeenCalledTimes(1);
    // Circuit-aware: the stale at index 1 short-circuits the batch (see test below), so
    // CA3's mocked 'error' entry is never fetched — errors stays 0, not 1. (The brief's
    // draft test expected errors:1 here, which contradicts its own short-circuit contract.)
    expect(gmgn.fetchTokenStats).toHaveBeenCalledTimes(2);
    expect(r).toEqual({ fetched: 1, stale: 2, errors: 0 });
  });
  it('stale short-circuits the rest of the batch (circuit open — do not hammer)', async () => {
    const gmgn = fakeAdapter([{ status: 'stale', reason: 'circuit' }]);
    const r = await runGmgnStatsOnce(gmgn, { capPerCycle: 3, paceMs: 0 });
    expect(gmgn.fetchTokenStats).toHaveBeenCalledTimes(1);
    expect(r.stale).toBe(3); // 1 observed + 2 skipped, all counted stale
  });
});
