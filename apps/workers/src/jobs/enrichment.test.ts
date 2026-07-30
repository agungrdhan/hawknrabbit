import { describe, it, expect, vi } from 'vitest';
import { runEnrichmentOnce } from './enrichment.js';
import { ok, err } from '@scanner/core';

vi.mock('@scanner/core', async (orig) => {
  const actual = await orig<typeof import('@scanner/core')>();
  return {
    ...actual,
    insertSafety: vi.fn(async () => {}),
    storeRaw: vi.fn(async () => {}),
  };
});

describe('runEnrichmentOnce', () => {
  it('counts processed/gatedFail via the real gate engine and skips non-ok', async () => {
    const now = new Date();
    const secure = { mintAuthorityRevoked: true, freezeAuthorityRevoked: true, top10HolderPct: 10, lpBurnedOrLocked: true, honeypot: false };
    const adapter = {
      name: 'helius',
      enabled: true,
      fetch: vi.fn(async (ca: string) =>
        ca === 'FAILGATE'
          ? ok({ ca, ...secure, mintAuthorityRevoked: false, fetchedAt: now }, now)
          : ca === 'BAD'
            ? err('no data')
            : ok({ ca, ...secure, fetchedAt: now }, now),
      ),
    } as any;

    const res = await runEnrichmentOnce(['FAILGATE', 'BAD', 'PASS'], adapter);
    // FAILGATE: ok but mint authority not revoked -> gate fails -> processed++, gatedFail++
    // BAD: non-ok adapter result -> skipped (not processed, not error)
    // PASS: all gates favorable -> passed -> processed++ only
    expect(res.processed).toBe(2);
    expect(res.gatedFail).toBe(1);
    expect(res.errors).toBe(0);
  });
});
