import { describe, it, expect, vi, beforeEach } from 'vitest';
import { runAthBackfillOnce } from './athBackfill.js';
import { athBackfillTargets, applyAthBackfill, markAthBackfillAttempt, storeRaw } from '@scanner/core';

vi.mock('@scanner/core', async (orig) => {
  const actual = await orig<typeof import('@scanner/core')>();
  return {
    ...actual,
    athBackfillTargets: vi.fn(async () => []),
    applyAthBackfill: vi.fn(async () => {}),
    markAthBackfillAttempt: vi.fn(async () => {}),
    storeRaw: vi.fn(async () => {}),
  };
});

const targets = [
  { ca: 'CA_OK', mcap: 1_000_000, priceUsd: 0.001 },     // supply 1e9; maxPrice 0.005 -> ath 5_000_000
  { ca: 'CA_NOSNAP', mcap: null, priceUsd: null },        // no-supply skip, NOT stamped
  { ca: 'CA_EMPTY', mcap: 500_000, priceUsd: 0.002 },     // ok response, maxPrice null -> attempt-stamped only
  { ca: 'CA_429', mcap: 500_000, priceUsd: 0.002 },       // transport error -> NOT stamped, counted error
];

function fakeAdapter(byCa: Record<string, { status: string; data?: unknown; reason?: string }>) {
  return {
    enabled: true,
    fetchPriceHistory: vi.fn(async (ca: string) => byCa[ca]),
  } as any;
}

describe('runAthBackfillOnce', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('ok -> applyAthBackfill(ca, maxPrice*supply); empty -> markAthBackfillAttempt; no-snapshot skip unstamped; transport error unstamped', async () => {
    vi.mocked(athBackfillTargets).mockResolvedValueOnce(targets as any);
    const adapter = fakeAdapter({
      CA_OK: { status: 'ok', data: { maxPrice: 0.005, raw: { ok: true } } },
      CA_EMPTY: { status: 'ok', data: { maxPrice: null, raw: {} } },
      CA_429: { status: 'error', reason: 'birdeye HTTP 429' },
    });

    const r = await runAthBackfillOnce(adapter, { capPerCycle: 4, paceMs: 0, minLiquidityUsd: 20_000 });

    // CA_NOSNAP has no mcap/priceUsd -- skipped before ever calling the adapter.
    expect(adapter.fetchPriceHistory).toHaveBeenCalledTimes(3);
    expect(adapter.fetchPriceHistory).not.toHaveBeenCalledWith('CA_NOSNAP', expect.anything());

    expect(vi.mocked(applyAthBackfill)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(applyAthBackfill)).toHaveBeenCalledWith('CA_OK', 5_000_000);

    expect(vi.mocked(markAthBackfillAttempt)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(markAthBackfillAttempt)).toHaveBeenCalledWith('CA_EMPTY');

    // CA_OK's ok response is persisted via storeRaw; CA_EMPTY's usable-but-empty
    // response is too (it was still a real Birdeye response).
    expect(vi.mocked(storeRaw)).toHaveBeenCalledTimes(2);

    // Counting contract: backfilled = applyAthBackfill ran (CA_OK); skipped = no-supply
    // skips AND empty-history attempt-stamps, both "nothing to write, moved on"
    // (CA_NOSNAP + CA_EMPTY); errors = transport errors (CA_429).
    expect(r).toEqual({ backfilled: 1, skipped: 2, errors: 1 });
  });

  it('stale adapter result is counted as an error and leaves the token unstamped', async () => {
    vi.mocked(athBackfillTargets).mockResolvedValueOnce([
      { ca: 'CA_STALE', mcap: 500_000, priceUsd: 0.002 },
    ] as any);
    const adapter = fakeAdapter({
      CA_STALE: { status: 'stale', reason: 'circuit' },
    });

    const r = await runAthBackfillOnce(adapter, { capPerCycle: 1, paceMs: 0, minLiquidityUsd: 20_000 });

    expect(vi.mocked(applyAthBackfill)).not.toHaveBeenCalled();
    expect(vi.mocked(markAthBackfillAttempt)).not.toHaveBeenCalled();
    expect(r).toEqual({ backfilled: 0, skipped: 0, errors: 1 });
  });

  it('does not pace between calls when paceMs is 0', async () => {
    vi.mocked(athBackfillTargets).mockResolvedValueOnce(targets as any);
    const adapter = fakeAdapter({
      CA_OK: { status: 'ok', data: { maxPrice: 0.005, raw: {} } },
      CA_EMPTY: { status: 'ok', data: { maxPrice: null, raw: {} } },
      CA_429: { status: 'error', reason: 'birdeye HTTP 429' },
    });
    const setTimeoutSpy = vi.spyOn(global, 'setTimeout');

    await runAthBackfillOnce(adapter, { capPerCycle: 4, paceMs: 0, minLiquidityUsd: 20_000 });

    expect(setTimeoutSpy).not.toHaveBeenCalled();
    setTimeoutSpy.mockRestore();
  });

  it('returns zero counts and skips fetching targets when the adapter is disabled', async () => {
    const adapter = { enabled: false, fetchPriceHistory: vi.fn() } as any;

    const r = await runAthBackfillOnce(adapter, { capPerCycle: 4, paceMs: 0, minLiquidityUsd: 20_000 });

    expect(vi.mocked(athBackfillTargets)).not.toHaveBeenCalled();
    expect(adapter.fetchPriceHistory).not.toHaveBeenCalled();
    expect(r).toEqual({ backfilled: 0, skipped: 0, errors: 0 });
  });
});
