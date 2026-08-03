import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseTokenStats, GmgnAdapter } from './gmgn.js';

const fixture = JSON.parse(readFileSync(new URL('./__fixtures__/gmgn-token-stat.json', import.meta.url), 'utf8'));

describe('parseTokenStats', () => {
  it('extracts all seven stats from the captured fixture (0-100 percent scale)', () => {
    const s = parseTokenStats(fixture);
    // Fixture is synthetic (see task-1-report.md — all four candidate GMGN endpoints
    // returned Cloudflare 403 during capture). Values below are the literals baked into
    // __fixtures__/gmgn-token-stat.json; the source fields are 0-1 ratios (e.g. 0.183),
    // converted here to the 0-100 scale the adapter returns (18.3).
    expect(s.holders).toBe(842);
    expect(s.topHoldersPct).toBeCloseTo(18.3);
    expect(s.bundlerPct).toBeCloseTo(4.2);
    expect(s.phishingPct).toBeCloseTo(1.1);
    expect(s.insidersPct).toBeCloseTo(6.7);
    expect(s.freshWallets).toBe(57);
    expect(s.bundledWallets).toBe(12);
    expect(s.devPct).toBeCloseTo(0);          // 0 is a real value, not null
    expect(s.snipersPct).toBeCloseTo(31);     // ratio ×100
    expect(s.rugPct).toBeCloseTo(25);
    expect(s.totalFeesSol).toBeCloseTo(87.5); // SOL amount — NOT percent-scaled
    expect(s.athMcap).toBe(1250000);          // USD — NOT percent-scaled
  });
  it('malformed / empty / non-object bodies -> all-null, never throws', () => {
    for (const bad of [null, undefined, 'html', 42, {}, { data: null }, { data: 'x' }]) {
      const s = parseTokenStats(bad);
      expect(s).toEqual({
        topHoldersPct: null, bundlerPct: null, phishingPct: null, insidersPct: null,
        holders: null, freshWallets: null, bundledWallets: null,
        devPct: null, snipersPct: null, rugPct: null, totalFeesSol: null, athMcap: null,
      });
    }
  });
  it('non-finite / wrong-type field values -> null for that field only', () => {
    const s = parseTokenStats({ ...fixture, data: { ...(fixture as any).data, holder_count: 'many' } });
    expect(s.holders).toBeNull();
  });
});

describe('GmgnAdapter circuit breaker', () => {
  const failFetch = (async () => ({ ok: false, status: 403 })) as unknown as typeof fetch;
  it('trips after 5 consecutive failures and reports stale during cooldown', async () => {
    let now = 0;
    const a = new GmgnAdapter(failFetch, () => now);
    for (let i = 0; i < 5; i++) expect((await a.fetchTokenStats('CA')).status).toBe('error');
    const tripped = await a.fetchTokenStats('CA');
    expect(tripped.status).toBe('stale'); // no fetch attempted while tripped
    now = 31 * 60_000; // past cooldown
    expect((await a.fetchTokenStats('CA')).status).toBe('error'); // retries again
  });
  it('respects a custom tripThreshold (I7: config-driven, not hardcoded)', async () => {
    let now = 0;
    const a = new GmgnAdapter(failFetch, () => now, { tripThreshold: 2 });
    for (let i = 0; i < 2; i++) expect((await a.fetchTokenStats('CA')).status).toBe('error');
    const tripped = await a.fetchTokenStats('CA');
    expect(tripped.status).toBe('stale'); // tripped after only 2 failures, not the default 5
  });
  it('a success resets the failure count', async () => {
    let fail = true;
    const flaky = (async () => fail
      ? { ok: false, status: 500 }
      : { ok: true, status: 200, json: async () => fixture }) as unknown as typeof fetch;
    const a = new GmgnAdapter(flaky, () => 0);
    for (let i = 0; i < 4; i++) await a.fetchTokenStats('CA');
    fail = false;
    expect((await a.fetchTokenStats('CA')).status).toBe('ok');
    fail = true;
    for (let i = 0; i < 4; i++) expect((await a.fetchTokenStats('CA')).status).toBe('error');
    expect((await a.fetchTokenStats('CA')).status).toBe('error'); // 5th after reset — still not tripped until next call
  });
});
