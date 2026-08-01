import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { inArray, eq } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import { tokens, tokenSnapshots, holderSamples, wallets, walletEvents } from '../db/schema.js';
import { tokenSeries, sparklines } from './series.js';

const CA = 'ITEST_SERIES_1';
const CA_EMPTY = 'ITEST_SERIES_EMPTY';
const W = 'ITEST_SERIES_WALLET';
const SIGS = ['ITEST_SER_SIG_1', 'ITEST_SER_SIG_2', 'ITEST_SER_SIG_3'];
const h = 3600_000;

describe('tokenSeries / sparklines (requires Postgres + migrations)', () => {
  beforeAll(async () => {
    const db = getDb();
    await db.delete(walletEvents).where(inArray(walletEvents.txSig, SIGS));
    await db.delete(wallets).where(eq(wallets.address, W));
    await db.delete(holderSamples).where(inArray(holderSamples.tokenCa, [CA, CA_EMPTY]));
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, [CA, CA_EMPTY]));
    await db.delete(tokens).where(inArray(tokens.ca, [CA, CA_EMPTY]));
    await db.insert(tokens).values([{ ca: CA }, { ca: CA_EMPTY }]);
    // snapshots at -20h, -10h, -1h (inside 24h) and -30h (outside)
    await db.insert(tokenSnapshots).values([
      { tokenCa: CA, ts: new Date(Date.now() - 30 * h), priceUsd: 99, liquidityUsd: 9, volume24h: 9, source: 'dexscreener' },
      { tokenCa: CA, ts: new Date(Date.now() - 20 * h), priceUsd: 1.0, liquidityUsd: 100, volume24h: 10, source: 'dexscreener' },
      { tokenCa: CA, ts: new Date(Date.now() - 10 * h), priceUsd: 2.0, liquidityUsd: 200, volume24h: 20, source: 'dexscreener' },
      { tokenCa: CA, ts: new Date(Date.now() - 1 * h), priceUsd: 3.0, liquidityUsd: 300, volume24h: 30, source: 'dexscreener' },
    ]);
    await db.insert(holderSamples).values([
      { tokenCa: CA, ts: new Date(Date.now() - 5 * h), holders: 50 },
      { tokenCa: CA, ts: new Date(Date.now() - 2 * h), holders: 80 },
    ]);
    await db.insert(wallets).values({ address: W, label: 'itest', active: true });
    await db.insert(walletEvents).values([
      { wallet: W, tokenCa: CA, ts: new Date(Date.now() - 8 * h), side: 'buy', solAmount: 2, tokenAmount: 100, txSig: SIGS[0]! },
      { wallet: W, tokenCa: CA, ts: new Date(Date.now() - 4 * h), side: 'sell', solAmount: 0.5, tokenAmount: 25, txSig: SIGS[1]! },
      { wallet: W, tokenCa: CA, ts: new Date(Date.now() - 3 * h), side: 'buy', solAmount: 1, tokenAmount: 50, txSig: SIGS[2]! },
    ]);
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(walletEvents).where(inArray(walletEvents.txSig, SIGS));
    await db.delete(wallets).where(eq(wallets.address, W));
    await db.delete(holderSamples).where(inArray(holderSamples.tokenCa, [CA, CA_EMPTY]));
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, [CA, CA_EMPTY]));
    await db.delete(tokens).where(inArray(tokens.ca, [CA, CA_EMPTY]));
    await closeDb();
  });

  it('windows to `hours`, buckets ≤ requested, ascending midpoint timestamps inside the window', async () => {
    const s = await tokenSeries(CA, 24);
    expect(s.hours).toBe(24);
    expect(s.price.length).toBeGreaterThanOrEqual(3); // 3 in-window snapshots, distinct buckets
    expect(s.price.length).toBeLessThanOrEqual(300);
    const values = s.price.map(([, v]) => v);
    expect(values).toContain(1.0);
    expect(values).not.toContain(99); // -30h snapshot excluded
    const ts = s.price.map(([t]) => t);
    expect([...ts].sort((a, b) => a - b)).toEqual(ts); // ascending
    const start = Date.now() - 24 * h;
    for (const t of ts) { expect(t).toBeGreaterThan(start - 60_000); expect(t).toBeLessThan(Date.now() + 60_000); }
  });

  it('holders series present; empty for token with no samples', async () => {
    const s = await tokenSeries(CA, 24);
    expect(s.holders.map(([, v]) => v)).toEqual([50, 80]);
    const e = await tokenSeries(CA_EMPTY, 24);
    expect(e.price).toEqual([]);
    expect(e.holders).toEqual([]);
    expect(e.smartInflow).toEqual([]);
  });

  it('smartInflow is cumulative net SOL, starting at 0 at window start: buy 2 − sell 0.5 + buy 1 ⇒ last value 2.5', async () => {
    const s = await tokenSeries(CA, 24);
    expect(s.smartInflow.length).toBe(4); // leading [startMs, 0] + 3 events in 3 distinct buckets
    expect(s.smartInflow[0]![1]).toBeCloseTo(0);
    const start = Date.now() - 24 * h;
    expect(s.smartInflow[0]![0]).toBeGreaterThan(start - 60_000);
    expect(s.smartInflow[0]![0]).toBeLessThan(start + 60_000);
    expect(s.smartInflow[1]![1]).toBeCloseTo(2);
    expect(s.smartInflow[2]![1]).toBeCloseTo(1.5);
    expect(s.smartInflow[3]![1]).toBeCloseTo(2.5);
  });

  it('unknown CA returns all-empty series (no throw)', async () => {
    const s = await tokenSeries('ITEST_SERIES_NOPE', 24);
    expect(s.price).toEqual([]);
    expect(s.conviction).toEqual([]);
  });

  it('sparklines returns per-CA bucketed prices; CAs with no snapshots absent from map', async () => {
    const m = await sparklines([CA, CA_EMPTY], 24, 30);
    const sp = m.get(CA)!;
    expect(sp.length).toBeGreaterThanOrEqual(3);
    expect(sp.length).toBeLessThanOrEqual(30);
    expect(sp[sp.length - 1]).toBeCloseTo(3.0); // newest last
    expect(m.has(CA_EMPTY)).toBe(false);
    expect(await sparklines([], 24, 30)).toEqual(new Map());
  });
});
