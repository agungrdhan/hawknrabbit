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

// Mirrors the job's own 2020-01-01 floor constant (not exported).
const HISTORY_FROM_UNIX = 1_577_836_800;
const PAIR_CREATED = new Date('2024-06-01T00:00:00Z');
const FIRST_SEEN = new Date('2024-06-02T00:00:00Z');

const targets = [
  // supply 1e9; maxPrice 0.005 -> ath 5_000_000
  { ca: 'CA_OK', mcap: 1_000_000, priceUsd: 0.001, pairCreatedAt: PAIR_CREATED, firstSeenAt: FIRST_SEEN },
  // no-supply skip -- NOW stamped (I2), never calls the adapter
  { ca: 'CA_NOSNAP', mcap: null, priceUsd: null, pairCreatedAt: null, firstSeenAt: FIRST_SEEN },
  // ok response, maxPrice null -> attempt-stamped, counted as noHistory (not skipped)
  { ca: 'CA_EMPTY', mcap: 500_000, priceUsd: 0.002, pairCreatedAt: null, firstSeenAt: FIRST_SEEN },
  // rate-limit transport error -> NOT stamped, counted as error, retried next cycle
  { ca: 'CA_429', mcap: 500_000, priceUsd: 0.002, pairCreatedAt: null, firstSeenAt: FIRST_SEEN },
  // permanent (non-429) HTTP 4xx -> stamped (I2), counted as error
  { ca: 'CA_400', mcap: 500_000, priceUsd: 0.002, pairCreatedAt: null, firstSeenAt: FIRST_SEEN },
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

  it('ok -> applyAthBackfill(ca, maxPrice*supply); empty -> stamped/noHistory; no-supply -> stamped/skipped; 429 unstamped; permanent 4xx stamped', async () => {
    vi.mocked(athBackfillTargets).mockResolvedValueOnce(targets as any);
    const adapter = fakeAdapter({
      CA_OK: { status: 'ok', data: { maxPrice: 0.005, raw: { ok: true } } },
      CA_EMPTY: { status: 'ok', data: { maxPrice: null, raw: {} } },
      CA_429: { status: 'error', reason: 'birdeye HTTP 429' },
      CA_400: { status: 'error', reason: 'birdeye HTTP 400' },
    });

    const r = await runAthBackfillOnce(adapter, { capPerCycle: 5, paceMs: 0, minLiquidityUsd: 20_000 });

    // CA_NOSNAP has no mcap/priceUsd -- skipped before ever calling the adapter.
    expect(adapter.fetchPriceHistory).toHaveBeenCalledTimes(4);
    expect(adapter.fetchPriceHistory).not.toHaveBeenCalledWith('CA_NOSNAP', expect.anything());

    expect(vi.mocked(applyAthBackfill)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(applyAthBackfill)).toHaveBeenCalledWith('CA_OK', 5_000_000);

    // Stamped: CA_NOSNAP (no-supply skip), CA_EMPTY (usable-but-empty), CA_400 (permanent
    // rejection). NOT stamped: CA_429 (transient -- retried next cycle).
    expect(vi.mocked(markAthBackfillAttempt)).toHaveBeenCalledTimes(3);
    expect(vi.mocked(markAthBackfillAttempt)).toHaveBeenCalledWith('CA_NOSNAP');
    expect(vi.mocked(markAthBackfillAttempt)).toHaveBeenCalledWith('CA_EMPTY');
    expect(vi.mocked(markAthBackfillAttempt)).toHaveBeenCalledWith('CA_400');
    expect(vi.mocked(markAthBackfillAttempt)).not.toHaveBeenCalledWith('CA_429');

    // CA_OK's ok response is persisted via storeRaw; CA_EMPTY's usable-but-empty
    // response is too (it was still a real Birdeye response). CA_429/CA_400 never reach
    // storeRaw (they failed at the HTTP layer).
    expect(vi.mocked(storeRaw)).toHaveBeenCalledTimes(2);

    // Counting contract: backfilled = applyAthBackfill ran (CA_OK); skipped = no-supply
    // skips only (CA_NOSNAP); noHistory = usable-but-empty attempt-stamps (CA_EMPTY);
    // errors = transport/HTTP errors (CA_429 + CA_400).
    expect(r).toEqual({ backfilled: 1, skipped: 1, noHistory: 1, errors: 2 });
  });

  it('stale adapter result is counted as an error and leaves the token unstamped', async () => {
    vi.mocked(athBackfillTargets).mockResolvedValueOnce([
      { ca: 'CA_STALE', mcap: 500_000, priceUsd: 0.002, pairCreatedAt: null, firstSeenAt: FIRST_SEEN },
    ] as any);
    const adapter = fakeAdapter({
      CA_STALE: { status: 'stale', reason: 'circuit' },
    });

    const r = await runAthBackfillOnce(adapter, { capPerCycle: 1, paceMs: 0, minLiquidityUsd: 20_000 });

    expect(vi.mocked(applyAthBackfill)).not.toHaveBeenCalled();
    expect(vi.mocked(markAthBackfillAttempt)).not.toHaveBeenCalled();
    expect(r).toEqual({ backfilled: 0, skipped: 0, noHistory: 0, errors: 1 });
  });

  it('derives fromUnix from pairCreatedAt minus a 7-day buffer, clamped to the 2020 floor (I5)', async () => {
    vi.mocked(athBackfillTargets).mockResolvedValueOnce([
      { ca: 'CA_OK', mcap: 1_000_000, priceUsd: 0.001, pairCreatedAt: PAIR_CREATED, firstSeenAt: FIRST_SEEN },
    ] as any);
    const adapter = fakeAdapter({ CA_OK: { status: 'ok', data: { maxPrice: 0.005, raw: {} } } });

    await runAthBackfillOnce(adapter, { capPerCycle: 1, paceMs: 0, minLiquidityUsd: 20_000 });

    const expectedFromUnix = Math.max(
      HISTORY_FROM_UNIX,
      Math.floor(PAIR_CREATED.getTime() / 1000) - 7 * 86_400,
    );
    expect(adapter.fetchPriceHistory).toHaveBeenCalledWith('CA_OK', expectedFromUnix);
  });

  it('falls back to firstSeenAt when pairCreatedAt is null', async () => {
    vi.mocked(athBackfillTargets).mockResolvedValueOnce([
      { ca: 'CA_OK', mcap: 1_000_000, priceUsd: 0.001, pairCreatedAt: null, firstSeenAt: FIRST_SEEN },
    ] as any);
    const adapter = fakeAdapter({ CA_OK: { status: 'ok', data: { maxPrice: 0.005, raw: {} } } });

    await runAthBackfillOnce(adapter, { capPerCycle: 1, paceMs: 0, minLiquidityUsd: 20_000 });

    const expectedFromUnix = Math.max(
      HISTORY_FROM_UNIX,
      Math.floor(FIRST_SEEN.getTime() / 1000) - 7 * 86_400,
    );
    expect(adapter.fetchPriceHistory).toHaveBeenCalledWith('CA_OK', expectedFromUnix);
  });

  it('does not pace between calls when paceMs is 0', async () => {
    vi.mocked(athBackfillTargets).mockResolvedValueOnce(targets as any);
    const adapter = fakeAdapter({
      CA_OK: { status: 'ok', data: { maxPrice: 0.005, raw: {} } },
      CA_EMPTY: { status: 'ok', data: { maxPrice: null, raw: {} } },
      CA_429: { status: 'error', reason: 'birdeye HTTP 429' },
      CA_400: { status: 'error', reason: 'birdeye HTTP 400' },
    });
    const setTimeoutSpy = vi.spyOn(global, 'setTimeout');

    await runAthBackfillOnce(adapter, { capPerCycle: 5, paceMs: 0, minLiquidityUsd: 20_000 });

    expect(setTimeoutSpy).not.toHaveBeenCalled();
    setTimeoutSpy.mockRestore();
  });

  it('returns zero counts and skips fetching targets when the adapter is disabled', async () => {
    const adapter = { enabled: false, fetchPriceHistory: vi.fn() } as any;

    const r = await runAthBackfillOnce(adapter, { capPerCycle: 4, paceMs: 0, minLiquidityUsd: 20_000 });

    expect(vi.mocked(athBackfillTargets)).not.toHaveBeenCalled();
    expect(adapter.fetchPriceHistory).not.toHaveBeenCalled();
    expect(r).toEqual({ backfilled: 0, skipped: 0, noHistory: 0, errors: 0 });
  });
});
