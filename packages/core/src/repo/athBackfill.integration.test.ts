import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { getDb, closeDb } from '../db/client.js';
import { tokens, tokenSnapshots } from '../db/schema.js';
import { eq, inArray } from 'drizzle-orm';
import { applyAthBackfill, markAthBackfillAttempt, athBackfillTargets } from './athBackfill.js';

// Requires migration 0012 (tokens.ath_backfilled_at) applied to the target DB.
const CA_A = 'INTEG_ATH_A'; // active, liq 50_000, never backfilled
const CA_B = 'INTEG_ATH_B'; // active, liq 30_000, athBackfilledAt already set
const CA_C = 'INTEG_ATH_C'; // active, liq 5_000 (below minLiquidityUsd)
const CA_D = 'INTEG_ATH_D'; // stale snapshot (72h old), liq 50_000
const CA_E = 'INTEG_ATH_E'; // active, liq 80_000, never backfilled -- most liquid

const ALL_CAS = [CA_A, CA_B, CA_C, CA_D, CA_E];

const hoursAgo = (h: number) => new Date(Date.now() - h * 3600_000);

describe('athBackfill repo (requires local Postgres + migration 0012)', () => {
  beforeAll(async () => {
    const db = getDb();
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL_CAS));
    await db.delete(tokens).where(inArray(tokens.ca, ALL_CAS));

    await db.insert(tokens).values([
      { ca: CA_A },
      { ca: CA_B, athBackfilledAt: hoursAgo(1) },
      { ca: CA_C },
      { ca: CA_D },
      { ca: CA_E },
    ]);

    await db.insert(tokenSnapshots).values([
      { tokenCa: CA_A, ts: hoursAgo(1), priceUsd: 0.001, mcap: 100_000, liquidityUsd: 50_000, source: 'dexscreener' },
      { tokenCa: CA_B, ts: hoursAgo(1), priceUsd: 0.002, mcap: 200_000, liquidityUsd: 30_000, source: 'dexscreener' },
      { tokenCa: CA_C, ts: hoursAgo(1), priceUsd: 0.0005, mcap: 50_000, liquidityUsd: 5_000, source: 'dexscreener' },
      { tokenCa: CA_D, ts: hoursAgo(72), priceUsd: 0.003, mcap: 300_000, liquidityUsd: 50_000, source: 'dexscreener' },
      { tokenCa: CA_E, ts: hoursAgo(1), priceUsd: 0.004, mcap: 400_000, liquidityUsd: 80_000, source: 'dexscreener' },
    ]);
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL_CAS));
    await db.delete(tokens).where(inArray(tokens.ca, ALL_CAS));
    await closeDb();
  });

  it('athBackfillTargets: excludes already-backfilled (B), thin-liquidity (C), and stale (D); includes never-backfilled active liquid tokens (A, E)', async () => {
    const rows = await athBackfillTargets(500, 20_000);
    const cas = rows.map((r) => r.ca);
    const ours = cas.filter((ca) => ALL_CAS.includes(ca));
    expect(ours).toEqual([CA_E, CA_A]); // liquidity DESC: E (80k) before A (50k)
    expect(cas).not.toContain(CA_B);
    expect(cas).not.toContain(CA_C);
    expect(cas).not.toContain(CA_D);
  });

  it('athBackfillTargets: rows carry the latest snapshot mcap/priceUsd', async () => {
    const rows = await athBackfillTargets(500, 20_000);
    const a = rows.find((r) => r.ca === CA_A);
    const e = rows.find((r) => r.ca === CA_E);
    expect(a).toMatchObject({ ca: CA_A, mcap: 100_000, priceUsd: 0.001 });
    expect(e).toMatchObject({ ca: CA_E, mcap: 400_000, priceUsd: 0.004 });
  });

  it('athBackfillTargets: rows carry pairCreatedAt/firstSeenAt as Date instances (I5)', async () => {
    const rows = await athBackfillTargets(500, 20_000);
    const a = rows.find((r) => r.ca === CA_A);
    expect(a).toBeDefined();
    expect(a!.firstSeenAt).toBeInstanceOf(Date);
    // pairCreatedAt was never set on CA_A -> null is a valid fallback-to-firstSeenAt case.
    expect(a!.pairCreatedAt === null || a!.pairCreatedAt instanceof Date).toBe(true);
  });

  it('applyAthBackfill: sets the high-water ATH and stamps ath_backfilled_at; a later lower call keeps the high-water (GREATEST)', async () => {
    await applyAthBackfill(CA_A, 2_000_000);
    let [row] = await getDb().select().from(tokens).where(eq(tokens.ca, CA_A));
    expect(row?.athMcapObserved).toBe(2_000_000);
    expect(row?.athBackfilledAt).not.toBeNull();

    // applyAthBackfill would not normally run twice on the same CA (a stamped token is
    // never refetched), but the GREATEST semantics are still guarded here.
    await applyAthBackfill(CA_A, 500_000);
    [row] = await getDb().select().from(tokens).where(eq(tokens.ca, CA_A));
    expect(row?.athMcapObserved).toBe(2_000_000);

    // Now backfilled -- drops out of the target set.
    const rows = await athBackfillTargets(500, 20_000);
    expect(rows.map((r) => r.ca)).not.toContain(CA_A);
  });

  it('markAthBackfillAttempt: stamps ath_backfilled_at without touching ath_mcap_observed', async () => {
    const before = (await getDb().select().from(tokens).where(eq(tokens.ca, CA_C)))[0];
    expect(before?.athMcapObserved).toBeNull();
    expect(before?.athBackfilledAt).toBeNull();

    await markAthBackfillAttempt(CA_C);

    const after = (await getDb().select().from(tokens).where(eq(tokens.ca, CA_C)))[0];
    expect(after?.athBackfilledAt).not.toBeNull();
    expect(after?.athMcapObserved).toBeNull();
  });
});
