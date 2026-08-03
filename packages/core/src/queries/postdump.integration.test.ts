import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { inArray } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import { tokens, tokenSnapshots } from '../db/schema.js';
import { postDumpSeries } from './postdump.js';

const CA = 'ITEST_POSTDUMP_1';
const h = 3600_000;

describe('postDumpSeries (requires Postgres + migrations)', () => {
  beforeAll(async () => {
    const db = getDb();
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, [CA]));
    await db.delete(tokens).where(inArray(tokens.ca, [CA]));
    await db.insert(tokens).values([{ ca: CA }]);
    await db.insert(tokenSnapshots).values([
      // -80h: the observed ATH mcap, well inside the 98h window.
      { tokenCa: CA, ts: new Date(Date.now() - 80 * h), mcap: 2_000_000, priceUsd: 10, source: 'dexscreener' },
      // -30h
      { tokenCa: CA, ts: new Date(Date.now() - 30 * h), priceUsd: 4, volume24h: 40_000, source: 'dexscreener' },
      // -24h (within the [-26h,-22h] vol24Prev window)
      { tokenCa: CA, ts: new Date(Date.now() - 24 * h), volume24h: 50_000, source: 'dexscreener' },
      // -1h: latest snapshot -> currentMcap / vol24Now
      { tokenCa: CA, ts: new Date(Date.now() - 1 * h), mcap: 150_000, priceUsd: 1, volume24h: 60_000, source: 'dexscreener' },
    ]);
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, [CA]));
    await db.delete(tokens).where(inArray(tokens.ca, [CA]));
    await closeDb();
  });

  it('computes observedAthMcap/currentMcap/vol24Now/vol24Prev/hourlyPrices over the window', async () => {
    const r = await postDumpSeries(CA, 98);
    expect(r.observedAthMcap).toBe(2_000_000);
    expect(r.currentMcap).toBe(150_000);
    expect(r.vol24Now).toBe(60_000);
    expect(r.vol24Prev).toBe(50_000);
    expect(r.hourlyPrices.length).toBeGreaterThanOrEqual(3);
    const sorted = [...r.hourlyPrices];
    // ascending-time (not ascending-value): just assert the endpoints reflect the
    // oldest (-80h, price 10) and newest (-1h, price 1) buckets.
    expect(r.hourlyPrices[0]).toBeCloseTo(10);
    expect(r.hourlyPrices[r.hourlyPrices.length - 1]).toBeCloseTo(1);
    expect(sorted).toEqual(r.hourlyPrices);
  });

  it('observedAthMcap scans FULL retention, not just the windowed totalHours (-200h is outside the 98h window)', async () => {
    await getDb().insert(tokenSnapshots).values([
      { tokenCa: CA, ts: new Date(Date.now() - 200 * h), mcap: 3_000_000, source: 'dexscreener' },
    ]);
    const r = await postDumpSeries(CA, 98);
    expect(r.observedAthMcap).toBe(3_000_000);
  });
});
