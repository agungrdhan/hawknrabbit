import { describe, it, expect, vi } from 'vitest';
import { runDiscoveryOnce } from './discovery.js';
import { ok, err, markRefreshAttempts } from '@scanner/core';

vi.mock('@scanner/core', async (orig) => {
  const actual = await orig<typeof import('@scanner/core')>();
  return {
    ...actual,
    upsertToken: vi.fn(async () => {}),
    insertSnapshot: vi.fn(async () => {}),
    storeRaw: vi.fn(async () => {}),
    activeRefreshSet: vi.fn(async () => ['KNOWN_1']),
    filterUnknownCas: vi.fn(async (cas: string[]) => cas.filter((c) => c !== 'KNOWN_1')),
    markRefreshAttempts: vi.fn(async () => {}),
  };
});

const now = new Date();
const mk = (ca: string) => ({
  discovered: { ca, name: ca, symbol: ca, pairCreatedAt: null },
  metrics: { ca, priceUsd: 1, mcap: 1, liquidityUsd: 1, volume24h: 1, fetchedAt: now },
});

describe('runDiscoveryOnce (firehose)', () => {
  it('intakes new CAs from feeds and refreshes the active set in batches', async () => {
    const dex = {
      fetchFeed: vi.fn(async (kind: string) =>
        kind === 'profiles' ? ok({ cas: ['NEW_1', 'KNOWN_1'], raw: {} }, now) : ok({ cas: ['NEW_2'], raw: {} }, now)),
      fetch: vi.fn(async (ca: string) => ok({ ...mk(ca), raw: {} }, now)),
      fetchBatch: vi.fn(async (cas: string[]) =>
        ok({ map: new Map(cas.map((c) => [c, mk(c)])), raw: {} }, now)),
    } as any;
    const helius = { enabled: false } as any;

    const res = await runDiscoveryOnce({ seedCas: [], dex, helius });
    expect(res.intakeNew).toBe(2);        // NEW_1 + NEW_2 (KNOWN_1 deduped out)
    expect(res.refreshed).toBe(1);        // KNOWN_1 via batch
    expect(res.errors).toBe(0);
    expect(dex.fetchBatch).toHaveBeenCalledWith(['KNOWN_1']);
    // rotation fairness: every attempted CA is stamped, even if the batch yields nothing
    expect(vi.mocked(markRefreshAttempts)).toHaveBeenCalledWith(['KNOWN_1']);
  });

  it('counts feed errors but keeps going; pump.fun skipped when helius disabled', async () => {
    const dex = {
      fetchFeed: vi.fn(async () => err('down')),
      fetch: vi.fn(),
      fetchBatch: vi.fn(async (cas: string[]) => ok({ map: new Map(), raw: {} }, now)),
    } as any;
    const res = await runDiscoveryOnce({ seedCas: [], dex, helius: { enabled: false } as any });
    expect(res.errors).toBe(2); // both feeds failed
    expect(res.intakeNew).toBe(0);
  });
});
