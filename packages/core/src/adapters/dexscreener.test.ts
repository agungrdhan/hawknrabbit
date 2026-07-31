import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseTokenPairs } from './dexscreener.js';

const body = JSON.parse(
  readFileSync(new URL('../../test/fixtures/dexscreener-tokens.json', import.meta.url), 'utf8'),
);
const now = new Date('2026-07-30T00:00:00Z');

describe('parseTokenPairs', () => {
  it('picks the highest-liquidity SOLANA pair and normalizes metrics', () => {
    const r = parseTokenPairs(body, 'CA_SOLANA_1', now);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.data.discovered.ca).toBe('CA_SOLANA_1');
    expect(r.data.discovered.symbol).toBe('RBT');
    expect(r.data.discovered.pairCreatedAt?.getTime()).toBe(1751000000000);
    expect(r.data.metrics.priceUsd).toBeCloseTo(0.00123);
    expect(r.data.metrics.liquidityUsd).toBe(42000);
    expect(r.data.metrics.volume24h).toBe(150000);
    expect(r.data.metrics.mcap).toBe(980000); // marketCap preferred over fdv
    expect(r.data.metrics.fetchedAt).toEqual(now);
  });

  it('ignores non-solana pairs entirely', () => {
    const ethOnly = { pairs: [body.pairs[1]] };
    const r = parseTokenPairs(ethOnly, 'CA_SOLANA_1', now);
    expect(r.status).toBe('error');
  });

  it('returns error when no pairs exist', () => {
    const r = parseTokenPairs({ pairs: [] }, 'CA_SOLANA_1', now);
    expect(r.status).toBe('error');
  });

  it('falls back to fdv when marketCap is absent', () => {
    const noMcap = { pairs: [{ ...body.pairs[0], marketCap: undefined }] };
    const r = parseTokenPairs(noMcap, 'CA_SOLANA_1', now);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.data.metrics.mcap).toBe(1200000);
  });
});
