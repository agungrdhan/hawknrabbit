import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { inArray, sql } from 'drizzle-orm';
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
    // Structurally self-diagnosing rather than size-dependent: verify the requested
    // cap (5000) still exceeds today's real eligible universe (same predicate as the
    // query) before trusting ordering assertions below. If this guard ever fires, the
    // shared dev DB has grown past the clamp and gmgnStatsTargets' ceiling (currently
    // 5000, see dashboard.ts) must be raised -- otherwise NULLS-FIRST real rows would
    // silently push our fixtures past indexOf's reach, exactly like the flake this
    // guard replaces.
    const eligibleRows = (await getDb().execute(sql`
      SELECT count(*)::int AS n FROM tokens t
      WHERE t.watchlist = true
         OR EXISTS (SELECT 1 FROM token_snapshots s
                    WHERE s.token_ca = t.ca AND s.ts > now() - interval '48 hours')
    `)) as unknown as Array<{ n: number }>;
    const eligibleCount = eligibleRows[0]?.n ?? 0;
    expect(eligibleCount + 5).toBeLessThanOrEqual(5000);

    // 5000 == gmgnStatsTargets' clamp ceiling: request the full active universe so
    // none of our fixtures can be truncated out before the ordering assertions below.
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
      devPct: 0, snipersPct: null, rugPct: 25, totalFeesSol: 87.5, athMcap: 1_250_000,
    });
    const [ws] = await getDb().select().from(walletStats).where(inArray(walletStats.tokenCa, [CA_NEW]));
    expect(ws!.topHoldersPct).toBe(12.5);
    expect(ws!.bundlerPct).toBeNull();
    expect(ws!.insidersPct).toBe(0); // 0 is a real value, distinct from null
    expect(ws!.devPct).toBe(0); // 0 is a real value, distinct from null
    expect(ws!.snipersPct).toBeNull();
    expect(ws!.rugPct).toBe(25);
    expect(ws!.totalFeesSol).toBe(87.5);
    expect(ws!.athMcap).toBe(1_250_000);
  });
});
