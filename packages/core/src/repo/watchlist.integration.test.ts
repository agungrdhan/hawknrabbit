import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import { tokens, tokenSnapshots } from '../db/schema.js';
import { setWatchlist } from './watchlist.js';
import { watchlistRows } from '../queries/dashboard.js';

const CA_PRICED = 'ITEST_WL_PRICED';
const CA_NOPRICE = 'ITEST_WL_NOPRICE';
const CA_ZERO_CONVICTION = 'ITEST_WL_ZERO';
const ALL = [CA_PRICED, CA_NOPRICE, CA_ZERO_CONVICTION];

describe('setWatchlist + watchlistRows (requires Postgres + migrations)', () => {
  beforeAll(async () => {
    const db = getDb();
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    await db.insert(tokens).values(ALL.map((ca) => ({ ca })));
    await db.insert(tokenSnapshots).values([
      { tokenCa: CA_PRICED, ts: new Date(Date.now() - 7200_000), priceUsd: 1.0, source: 'dexscreener' },
      { tokenCa: CA_PRICED, ts: new Date(Date.now() - 3600_000), priceUsd: 2.5, source: 'dexscreener' }, // latest
      { tokenCa: CA_NOPRICE, ts: new Date(Date.now() - 3600_000), source: 'dexscreener' },               // priceUsd null
      { tokenCa: CA_ZERO_CONVICTION, ts: new Date(Date.now() - 3600_000), priceUsd: 0.5, source: 'dexscreener' },
    ]);
  });
  afterAll(async () => {
    const db = getDb();
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    await closeDb();
  });

  it('star captures the LATEST snapshot price as baseline + stamps watchlisted_at', async () => {
    await setWatchlist(CA_PRICED, true);
    const [row] = await getDb().select().from(tokens).where(eq(tokens.ca, CA_PRICED));
    expect(row!.watchlist).toBe(true);
    expect(row!.watchPriceUsd).toBe(2.5); // latest, not the older 1.0
    expect(row!.watchlistedAt).not.toBeNull();
  });

  it('null-price token stars with null baseline (honest), still watchlisted', async () => {
    await setWatchlist(CA_NOPRICE, true);
    const [row] = await getDb().select().from(tokens).where(eq(tokens.ca, CA_NOPRICE));
    expect(row!.watchlist).toBe(true);
    expect(row!.watchPriceUsd).toBeNull();
  });

  it('unstar clears baseline; re-star re-baselines', async () => {
    await setWatchlist(CA_PRICED, false);
    let [row] = await getDb().select().from(tokens).where(eq(tokens.ca, CA_PRICED));
    expect(row!.watchlist).toBe(false);
    expect(row!.watchPriceUsd).toBeNull();
    expect(row!.watchlistedAt).toBeNull();
    await getDb().insert(tokenSnapshots).values({ tokenCa: CA_PRICED, ts: new Date(), priceUsd: 4.0, source: 'dexscreener' });
    await setWatchlist(CA_PRICED, true);
    [row] = await getDb().select().from(tokens).where(eq(tokens.ca, CA_PRICED));
    expect(row!.watchPriceUsd).toBe(4.0); // fresh baseline
  });

  it('watchlistRows: uncapped by conviction (zero-conviction token included), newest-starred first, carries baseline fields', async () => {
    await setWatchlist(CA_ZERO_CONVICTION, true); // starred AFTER CA_PRICED and CA_NOPRICE
    const rows = await watchlistRows();
    const mine = rows.filter((r) => ALL.includes(r.ca));
    expect(mine.map((r) => r.ca)).toContain(CA_ZERO_CONVICTION); // no score_history at all — still listed
    const iZero = rows.findIndex((r) => r.ca === CA_ZERO_CONVICTION);
    const iPriced = rows.findIndex((r) => r.ca === CA_PRICED);
    expect(iZero).toBeLessThan(iPriced); // newest star first
    expect(rows[iPriced]!.watchPriceUsd).toBe(4.0);
    expect(rows[iPriced]!.watchlistedAt).toBeInstanceOf(Date);
  });
});
