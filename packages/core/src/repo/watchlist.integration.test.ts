import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import { tokens, tokenSnapshots } from '../db/schema.js';
import { setWatchlist } from './watchlist.js';
import { insertSnapshot } from './snapshots.js';
import { watchlistRows } from '../queries/dashboard.js';

const CA_PRICED = 'ITEST_WL_PRICED';
const CA_NOPRICE = 'ITEST_WL_NOPRICE';
const CA_ZERO_CONVICTION = 'ITEST_WL_ZERO';
const CA_STALE_FILL = 'ITEST_WL_STALE_FILL';
const CA_NOT_WATCHLISTED = 'ITEST_WL_NOT_WATCHLISTED';
const CA_UNKNOWN = 'ITEST_WL_DOES_NOT_EXIST';
const ALL = [CA_PRICED, CA_NOPRICE, CA_ZERO_CONVICTION, CA_STALE_FILL, CA_NOT_WATCHLISTED];

describe('setWatchlist + watchlistRows (requires Postgres + migrations)', () => {
  beforeAll(async () => {
    const db = getDb();
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    await db.insert(tokens).values(ALL.map((ca) => ({ ca })));
    await db.insert(tokenSnapshots).values([
      { tokenCa: CA_PRICED, ts: new Date(Date.now() - 7200_000), priceUsd: 1.0, source: 'dexscreener' }, // 2h old, ignored either way
      { tokenCa: CA_PRICED, ts: new Date(Date.now() - 600_000), priceUsd: 2.5, source: 'dexscreener' }, // 10min old — fresh, latest
      { tokenCa: CA_NOPRICE, ts: new Date(Date.now() - 600_000), source: 'dexscreener' },               // fresh, priceUsd null
      { tokenCa: CA_ZERO_CONVICTION, ts: new Date(Date.now() - 600_000), priceUsd: 0.5, source: 'dexscreener' },
      { tokenCa: CA_STALE_FILL, ts: new Date(Date.now() - 7200_000), priceUsd: 0.9, source: 'dexscreener' }, // 2h old — stale
    ]);
  });
  afterAll(async () => {
    const db = getDb();
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    await closeDb();
  });

  it('star captures the LATEST FRESH (<=15min) snapshot price as baseline + stamps watchlisted_at', async () => {
    await setWatchlist(CA_PRICED, true);
    const [row] = await getDb().select().from(tokens).where(eq(tokens.ca, CA_PRICED));
    expect(row!.watchlist).toBe(true);
    expect(row!.watchPriceUsd).toBe(2.5); // fresh 10min-old snapshot, not the stale 2h-old 1.0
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

  // I1: stale baseline at star time — the fill-in happens later, via insertSnapshot.
  describe('stale-at-star baseline fills in from the first fresh snapshot (I1)', () => {
    it('star against only a stale (2h-old) snapshot leaves watch_price_usd null', async () => {
      await setWatchlist(CA_STALE_FILL, true);
      const [row] = await getDb().select().from(tokens).where(eq(tokens.ca, CA_STALE_FILL));
      expect(row!.watchlist).toBe(true);
      expect(row!.watchPriceUsd).toBeNull();
    });

    it('the next insertSnapshot with a real price fills the baseline', async () => {
      await insertSnapshot(
        { ca: CA_STALE_FILL, priceUsd: 3.0, mcap: 1, liquidityUsd: 1, volume24h: 1, fetchedAt: new Date() },
        'dexscreener',
      );
      const [row] = await getDb().select().from(tokens).where(eq(tokens.ca, CA_STALE_FILL));
      expect(row!.watchPriceUsd).toBe(3.0);
    });

    it('a SECOND insertSnapshot does NOT overwrite the now-set baseline (IS NULL guard)', async () => {
      await insertSnapshot(
        { ca: CA_STALE_FILL, priceUsd: 9.9, mcap: 1, liquidityUsd: 1, volume24h: 1, fetchedAt: new Date() },
        'dexscreener',
      );
      const [row] = await getDb().select().from(tokens).where(eq(tokens.ca, CA_STALE_FILL));
      expect(row!.watchPriceUsd).toBe(3.0); // unchanged
    });

    it('insertSnapshot never sets watch_price_usd for a non-watchlisted token', async () => {
      await insertSnapshot(
        { ca: CA_NOT_WATCHLISTED, priceUsd: 5.5, mcap: 1, liquidityUsd: 1, volume24h: 1, fetchedAt: new Date() },
        'dexscreener',
      );
      const [row] = await getDb().select().from(tokens).where(eq(tokens.ca, CA_NOT_WATCHLISTED));
      expect(row!.watchlist).toBe(false);
      expect(row!.watchPriceUsd).toBeNull();
    });
  });

  // I2: star endpoints must not silently no-op on an unknown CA.
  it('setWatchlist on an unknown CA returns false (no row matched)', async () => {
    const matched = await setWatchlist(CA_UNKNOWN, true);
    expect(matched).toBe(false);
  });
});
