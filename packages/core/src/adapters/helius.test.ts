import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  parseAssetAuthorities, computeTop10Pct, buildSecurity, deriveUiSupply, parsePumpFunCreates,
} from './helius.js';

const asset = JSON.parse(
  readFileSync(new URL('../../test/fixtures/helius-asset.json', import.meta.url), 'utf8'),
);
const largest = JSON.parse(
  readFileSync(new URL('../../test/fixtures/helius-largest.json', import.meta.url), 'utf8'),
);
const pump = JSON.parse(
  readFileSync(new URL('../../test/fixtures/helius-pumpfun.json', import.meta.url), 'utf8'),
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

  it('returns null (unknown) when token_info is present but the authority key is absent', () => {
    const a = parseAssetAuthorities({ token_info: { supply: 1, decimals: 0 } });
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

  it('yields 20% when supply is derived from the asset fixture (fixtures cohere)', () => {
    const ti = asset.result.token_info;
    const uiSupply = deriveUiSupply(ti.supply, ti.decimals);
    expect(computeTop10Pct(largest.result.value, uiSupply)).toBeCloseTo(20);
  });
});

describe('deriveUiSupply', () => {
  it('converts raw supply + decimals to UI units (asset fixture -> 1,000,000)', () => {
    const ti = asset.result.token_info;
    expect(deriveUiSupply(ti.supply, ti.decimals)).toBe(1_000_000);
  });

  it('returns null when supply is null/undefined', () => {
    expect(deriveUiSupply(null, 6)).toBeNull();
    expect(deriveUiSupply(undefined, 6)).toBeNull();
  });

  it('treats missing decimals as 0', () => {
    expect(deriveUiSupply(500, null)).toBe(500);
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

describe('parsePumpFunCreates', () => {
  it('extracts mints from CREATE txs only, deduped, skipping empty transfers', () => {
    expect(parsePumpFunCreates(pump)).toEqual(['PUMP_MINT_1', 'PUMP_MINT_2']);
  });
  it('returns [] for malformed bodies', () => {
    expect(parsePumpFunCreates(null)).toEqual([]);
  });
  it('denylists quote/stable mints (e.g. wSOL) so they are never mistaken for launches', () => {
    expect(parsePumpFunCreates(pump)).toEqual(['PUMP_MINT_1', 'PUMP_MINT_2']);
  });
});
