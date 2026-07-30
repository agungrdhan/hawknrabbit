import { describe, it, expect, vi } from 'vitest';
import { runDiscoveryOnce } from './discovery.js';
import { ok, err } from '@scanner/core';

vi.mock('@scanner/core', async (orig) => {
  const actual = await orig<typeof import('@scanner/core')>();
  return {
    ...actual,
    upsertToken: vi.fn(async () => {}),
    insertSnapshot: vi.fn(async () => {}),
    storeRaw: vi.fn(async () => {}),
  };
});

describe('runDiscoveryOnce', () => {
  it('counts processed and errors based on adapter results', async () => {
    const now = new Date();
    const adapter = {
      name: 'dexscreener',
      enabled: true,
      fetch: vi.fn(async (ca: string) =>
        ca === 'GOOD'
          ? ok(
              {
                discovered: { ca, name: 'G', symbol: 'G', pairCreatedAt: null },
                metrics: { ca, priceUsd: 1, mcap: 1, liquidityUsd: 1, volume24h: 1, fetchedAt: now },
                raw: { pairs: [] },
              },
              now,
            )
          : err('no pair'),
      ),
    } as any;

    const res = await runDiscoveryOnce(['GOOD', 'BAD'], adapter);
    expect(res.processed).toBe(1);
    expect(res.errors).toBe(1);
  });
});
