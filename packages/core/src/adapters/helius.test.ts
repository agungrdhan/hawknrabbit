import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseAssetAuthorities, computeTop10Pct, buildSecurity } from './helius.js';

const asset = JSON.parse(
  readFileSync(new URL('../../test/fixtures/helius-asset.json', import.meta.url), 'utf8'),
);
const largest = JSON.parse(
  readFileSync(new URL('../../test/fixtures/helius-largest.json', import.meta.url), 'utf8'),
);

describe('parseAssetAuthorities', () => {
  it('reports revoked when authorities are null', () => {
    const a = parseAssetAuthorities(asset.result);
    expect(a.mintAuthorityRevoked).toBe(true);
    expect(a.freezeAuthorityRevoked).toBe(true);
  });

  it('reports NOT revoked when an authority address is present', () => {
    const withAuth = { token_info: { mint_authority: 'SomeAddr', freeze_authority: null } };
    const a = parseAssetAuthorities(withAuth);
    expect(a.mintAuthorityRevoked).toBe(false);
    expect(a.freezeAuthorityRevoked).toBe(true);
  });

  it('returns null when token_info is missing', () => {
    const a = parseAssetAuthorities({});
    expect(a.mintAuthorityRevoked).toBeNull();
    expect(a.freezeAuthorityRevoked).toBeNull();
  });
});

describe('computeTop10Pct', () => {
  it('sums the top-10 holder uiAmounts as a percent of supply', () => {
    // 150000 + 50000 = 200000 of 1,000,000 supply = 20%
    const pct = computeTop10Pct(largest.result.value, 1_000_000);
    expect(pct).toBeCloseTo(20);
  });

  it('returns null when supply is null or zero', () => {
    expect(computeTop10Pct(largest.result.value, null)).toBeNull();
    expect(computeTop10Pct(largest.result.value, 0)).toBeNull();
  });
});

describe('buildSecurity', () => {
  it('assembles TokenSecurity, leaving lp/honeypot unknown in M0', () => {
    const now = new Date('2026-07-30T00:00:00Z');
    const sec = buildSecurity(
      'CA_SOLANA_1',
      { mintAuthorityRevoked: true, freezeAuthorityRevoked: true },
      20,
      now,
    );
    expect(sec.ca).toBe('CA_SOLANA_1');
    expect(sec.mintAuthorityRevoked).toBe(true);
    expect(sec.top10HolderPct).toBe(20);
    expect(sec.lpBurnedOrLocked).toBeNull();
    expect(sec.honeypot).toBeNull();
    expect(sec.fetchedAt).toEqual(now);
  });
});
