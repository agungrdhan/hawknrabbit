import { describe, it, expect, vi } from 'vitest';
import { runEnrichmentOnce } from './enrichment.js';
import { ok, err } from '@scanner/core';

vi.mock('@scanner/core', async (orig) => {
  const actual = await orig<typeof import('@scanner/core')>();
  return {
    ...actual,
    insertSafety: vi.fn(async () => {}),
    storeRaw: vi.fn(async () => {}),
    ensureTokenExists: vi.fn(async () => {}),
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
          ? ok({ security: { ca, ...secure, mintAuthorityRevoked: false, fetchedAt: now }, raw: {} }, now)
          : ca === 'BAD'
            ? err('no data')
            : ok({ security: { ca, ...secure, fetchedAt: now }, raw: {} }, now),
      ),
    } as any;

    const res = await runEnrichmentOnce(['FAILGATE', 'BAD', 'PASS'], adapter);
    // FAILGATE: ok but mint authority not revoked -> gate fails -> processed++, gatedFail++
    // BAD: non-ok (error) adapter result -> counted as an error, not processed
    // PASS: all gates favorable -> passed -> processed++ only
    expect(res.processed).toBe(2);
    expect(res.gatedFail).toBe(1);
    expect(res.errors).toBe(1);
  });
});
