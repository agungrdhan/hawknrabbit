import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseTokenOverview, parsePriceHistory, BirdeyeAdapter } from './birdeye.js';
import history from './__fixtures__/birdeye-history-price.json';

const overview = JSON.parse(
  readFileSync(new URL('../../test/fixtures/birdeye-overview.json', import.meta.url), 'utf8'),
);

describe('parseTokenOverview', () => {
  it('extracts holder count from body.data.holder', () => {
    expect(parseTokenOverview(overview)).toEqual({ holders: 1234 });
  });

  it('returns null when holder is missing', () => {
    expect(parseTokenOverview({ success: true, data: { address: 'X' } })).toEqual({ holders: null });
  });

  it('returns null when holder is not a finite number', () => {
    expect(parseTokenOverview({ data: { holder: 'lots' } })).toEqual({ holders: null });
    expect(parseTokenOverview({ data: { holder: NaN } })).toEqual({ holders: null });
    expect(parseTokenOverview({ data: { holder: Infinity } })).toEqual({ holders: null });
  });

  it('returns null for malformed bodies (missing data, null, non-object)', () => {
    expect(parseTokenOverview(null)).toEqual({ holders: null });
    expect(parseTokenOverview(undefined)).toEqual({ holders: null });
    expect(parseTokenOverview({})).toEqual({ holders: null });
    expect(parseTokenOverview('garbage')).toEqual({ holders: null });
    expect(parseTokenOverview({ data: null })).toEqual({ holders: null });
  });
});

describe('parsePriceHistory', () => {
  it('max of items[].value', () => {
    expect(parsePriceHistory(history).maxPrice).toBeCloseTo(0.00095);
  });
  it('empty items / missing data / malformed -> null, never throws', () => {
    for (const bad of [null, undefined, {}, { data: {} }, { data: { items: [] } }, { data: { items: 'x' } }, { data: { items: [{ value: 'NaN-ish' }] } }]) {
      expect(parsePriceHistory(bad).maxPrice).toBeNull();
    }
  });
  it('non-finite values ignored, finite max still found', () => {
    expect(parsePriceHistory({ data: { items: [{ value: null }, { value: 2 }, { value: Infinity }] } }).maxPrice).toBe(2);
  });
});

describe('BirdeyeAdapter', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is disabled without an api key and never calls fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const adapter = new BirdeyeAdapter(null);
    expect(adapter.enabled).toBe(false);
    const r = await adapter.fetchTokenOverview('CA_1');
    expect(r.status).toBe('error');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fetches with the expected URL and headers when enabled, returning holders + raw', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => overview,
    });
    vi.stubGlobal('fetch', fetchSpy);
    const adapter = new BirdeyeAdapter('secret-key');
    expect(adapter.enabled).toBe(true);
    const r = await adapter.fetchTokenOverview('CA_1');
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.data.holders).toBe(1234);
    expect(r.data.raw).toEqual(overview);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toBe('https://public-api.birdeye.so/defi/token_overview?address=CA_1');
    expect(init.headers).toMatchObject({
      'X-API-KEY': 'secret-key',
      'x-chain': 'solana',
      accept: 'application/json',
    });
  });

  it('returns an error result (not a throw) on a non-ok HTTP response, including 429', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: false, status: 429, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchSpy);
    const adapter = new BirdeyeAdapter('secret-key');
    const r = await adapter.fetchTokenOverview('CA_1');
    expect(r.status).toBe('error');
    if (r.status !== 'error') return;
    expect(r.reason).toMatch(/429/);
  });

  it('returns an error result when fetch throws (network failure)', async () => {
    const fetchSpy = vi.fn().mockRejectedValue(new Error('boom'));
    vi.stubGlobal('fetch', fetchSpy);
    const adapter = new BirdeyeAdapter('secret-key');
    const r = await adapter.fetchTokenOverview('CA_1');
    expect(r.status).toBe('error');
    if (r.status !== 'error') return;
    expect(r.reason).toMatch(/boom/);
  });

  it('fetchPriceHistory is disabled without an api key and never calls fetch', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const adapter = new BirdeyeAdapter(null);
    const r = await adapter.fetchPriceHistory('CA_1', 1_700_000_000);
    expect(r.status).toBe('error');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('fetchPriceHistory fetches with the expected URL and headers, returning maxPrice + raw', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => history,
    });
    vi.stubGlobal('fetch', fetchSpy);
    const adapter = new BirdeyeAdapter('secret-key');
    const r = await adapter.fetchPriceHistory('CA_1', 1_700_000_000);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.data.maxPrice).toBeCloseTo(0.00095);
    expect(r.data.raw).toEqual(history);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0]!;
    expect(url).toMatch(/^https:\/\/public-api\.birdeye\.so\/defi\/history_price\?address=CA_1&address_type=token&type=1D&time_from=1700000000&time_to=\d+$/);
    expect(init.headers).toMatchObject({
      'X-API-KEY': 'secret-key',
      'x-chain': 'solana',
      accept: 'application/json',
    });
  });

  it('fetchPriceHistory returns an error result (not a throw) on a non-ok HTTP response, including 429', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({ ok: false, status: 429, json: async () => ({}) });
    vi.stubGlobal('fetch', fetchSpy);
    const adapter = new BirdeyeAdapter('secret-key');
    const r = await adapter.fetchPriceHistory('CA_1', 1_700_000_000);
    expect(r.status).toBe('error');
    if (r.status !== 'error') return;
    expect(r.reason).toMatch(/429/);
  });

  it('fetchPriceHistory returns an error result when fetch throws (network failure)', async () => {
    const fetchSpy = vi.fn().mockRejectedValue(new Error('boom'));
    vi.stubGlobal('fetch', fetchSpy);
    const adapter = new BirdeyeAdapter('secret-key');
    const r = await adapter.fetchPriceHistory('CA_1', 1_700_000_000);
    expect(r.status).toBe('error');
    if (r.status !== 'error') return;
    expect(r.reason).toMatch(/boom/);
  });

  it('fetchPriceHistory returns an error result on an HTTP-200 success=false envelope, never treating it as usable-but-empty (I4)', async () => {
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: false, data: { items: [{ unixTime: 1, value: 0.001 }] } }),
    });
    vi.stubGlobal('fetch', fetchSpy);
    const adapter = new BirdeyeAdapter('secret-key');
    const r = await adapter.fetchPriceHistory('CA_1', 1_700_000_000);
    expect(r.status).toBe('error');
    if (r.status !== 'error') return;
    expect(r.reason).toMatch(/success/);
  });
});
