import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseTokenPairs, parseTokenFeed, parseTokenPairsMulti } from './dexscreener.js';

const body = JSON.parse(
  readFileSync(new URL('../../test/fixtures/dexscreener-tokens.json', import.meta.url), 'utf8'),
);
const now = new Date('2026-07-30T00:00:00Z');
const feed = JSON.parse(
  readFileSync(new URL('../../test/fixtures/dexscreener-feed.json', import.meta.url), 'utf8'),
);
const batch = JSON.parse(
  readFileSync(new URL('../../test/fixtures/dexscreener-batch.json', import.meta.url), 'utf8'),
);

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
    expect(r.data.discovered.imageUrl).toBe('https://img.example/x.png');
    expect(r.data.metrics.txns24h).toBe(200);
  });

  it('imageUrl is null when info is absent', () => {
    const noInfo = { pairs: [{ ...body.pairs[0], info: undefined }] };
    const r = parseTokenPairs(noInfo, 'CA_SOLANA_1', now);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.data.discovered.imageUrl).toBeNull();
  });

  it('txns24h is null when txns is absent', () => {
    const noTxns = { pairs: [{ ...body.pairs[0], txns: undefined }] };
    const r = parseTokenPairs(noTxns, 'CA_SOLANA_1', now);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.data.metrics.txns24h).toBeNull();
  });

  it('txns24h is null when both buys and sells are explicitly null', () => {
    const nullTxns = { pairs: [{ ...body.pairs[0], txns: { h24: { buys: null, sells: null } } }] };
    const r = parseTokenPairs(nullTxns, 'CA_SOLANA_1', now);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.data.metrics.txns24h).toBeNull();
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

describe('parseTokenFeed', () => {
  it('returns solana addresses, deduped, order-preserving', () => {
    expect(parseTokenFeed(feed)).toEqual(['FEED_CA_1', 'FEED_CA_2']);
  });
  it('returns [] for malformed bodies', () => {
    expect(parseTokenFeed(null)).toEqual([]);
    expect(parseTokenFeed({ nope: 1 })).toEqual([]);
  });
});

describe('parseTokenPairsMulti', () => {
  it('groups by solana base token, deepest-liquidity pair wins', () => {
    const m = parseTokenPairsMulti(batch, now, new Set(['BATCH_CA_1', 'BATCH_CA_2']));
    expect([...m.keys()].sort()).toEqual(['BATCH_CA_1', 'BATCH_CA_2']);
    expect(m.get('BATCH_CA_1')!.metrics.liquidityUsd).toBe(90000); // P2 beats P1
    expect(m.get('BATCH_CA_2')!.metrics.mcap).toBe(120000);        // fdv fallback
    expect(m.get('BATCH_CA_1')!.discovered.imageUrl).toBe('https://img.example/x.png');
    expect(m.get('BATCH_CA_1')!.metrics.txns24h).toBe(200);
    expect(m.get('BATCH_CA_2')!.discovered.imageUrl).toBeNull(); // no info on P3
    expect(m.get('BATCH_CA_2')!.metrics.txns24h).toBeNull();     // no txns on P3
  });
  it('returns an empty map for malformed bodies', () => {
    expect(parseTokenPairsMulti(null, now).size).toBe(0);
  });
  it('drops base tokens that were not requested', () => {
    const m = parseTokenPairsMulti(batch, now, new Set(['BATCH_CA_1']));
    expect([...m.keys()]).toEqual(['BATCH_CA_1']);
  });
  it('without a requested set, ingests all solana base tokens (back-compat)', () => {
    const m = parseTokenPairsMulti(batch, now);
    expect(m.has('UNREQUESTED_CA')).toBe(true);
  });
});
