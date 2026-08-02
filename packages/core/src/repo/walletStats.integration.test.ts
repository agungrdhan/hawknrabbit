import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { inArray } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import { tokens, tokenSnapshots, walletStats } from '../db/schema.js';
import { insertWalletStats, markGmgnAttempts } from './walletStats.js';
import { gmgnStatsTargets } from '../queries/dashboard.js';

const CA_NEW = 'ITEST_GMGN_NEW';        // active, never attempted -> first
const CA_OLD = 'ITEST_GMGN_OLD';        // active, attempted 2h ago -> second
const CA_JUST = 'ITEST_GMGN_JUST';      // active, attempted 1min ago -> last
const CA_STALE = 'ITEST_GMGN_STALE';    // snapshot >48h -> excluded
const CA_WL = 'ITEST_GMGN_WL';          // watchlisted, no snapshot -> still included (active ∪ watchlist)
const ALL = [CA_NEW, CA_OLD, CA_JUST, CA_STALE, CA_WL];
const h = 3600_000;

describe('walletStats repo + gmgnStatsTargets (requires Postgres + migrations)', () => {
  beforeAll(async () => {
    const db = getDb();
    await db.delete(walletStats).where(inArray(walletStats.tokenCa, ALL));
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    await db.insert(tokens).values([
      { ca: CA_NEW }, { ca: CA_OLD, lastGmgnAttemptAt: new Date(Date.now() - 2 * h) },
      { ca: CA_JUST, lastGmgnAttemptAt: new Date(Date.now() - 60_000) },
      { ca: CA_STALE }, { ca: CA_WL, watchlist: true },
    ]);
    await db.insert(tokenSnapshots).values([
      { tokenCa: CA_NEW, ts: new Date(Date.now() - h), source: 'dexscreener' },
      { tokenCa: CA_OLD, ts: new Date(Date.now() - h), source: 'dexscreener' },
      { tokenCa: CA_JUST, ts: new Date(Date.now() - h), source: 'dexscreener' },
      { tokenCa: CA_STALE, ts: new Date(Date.now() - 72 * h), source: 'dexscreener' },
    ]);
  });
  afterAll(async () => {
    const db = getDb();
    await db.delete(walletStats).where(inArray(walletStats.tokenCa, ALL));
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    await closeDb();
  });

  it('targets: active ∪ watchlist, attempt-rotation order, stale excluded', async () => {
    const t = await gmgnStatsTargets(5000);
    const mine = t.filter((ca) => ALL.includes(ca));
    expect(mine).not.toContain(CA_STALE);
    expect(mine).toContain(CA_WL);
    const i = (ca: string) => t.indexOf(ca);
    expect(i(CA_NEW)).toBeLessThan(i(CA_OLD));   // NULLS FIRST
    expect(i(CA_OLD)).toBeLessThan(i(CA_JUST));  // older attempt first
  });

  it('markGmgnAttempts stamps; insertWalletStats round-trips nullable stats', async () => {
    await markGmgnAttempts([CA_NEW]);
    const [row] = await getDb().select().from(tokens).where(inArray(tokens.ca, [CA_NEW]));
    expect(row!.lastGmgnAttemptAt).not.toBeNull();
    await insertWalletStats(CA_NEW, {
      topHoldersPct: 12.5, bundlerPct: null, phishingPct: 3, insidersPct: 0,
      holders: 800, freshWallets: 120, bundledWallets: null,
    });
    const [ws] = await getDb().select().from(walletStats).where(inArray(walletStats.tokenCa, [CA_NEW]));
    expect(ws!.topHoldersPct).toBe(12.5);
    expect(ws!.bundlerPct).toBeNull();
    expect(ws!.insidersPct).toBe(0); // 0 is a real value, distinct from null
  });
});
