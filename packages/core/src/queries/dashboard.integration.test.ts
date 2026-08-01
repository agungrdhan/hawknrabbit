import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sql } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import { tokens, tokenSnapshots, safetyChecks, wallets, walletEvents } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { dashboardRows, tokenDetail } from './dashboard.js';
import { insertScore } from '../repo/scores.js';
import { seedConfig } from '../db/seed.js';
import { computeScore } from '../scoring/score.js';
import { DEFAULT_V1_CONFIG } from '../scoring/config.js';
import type { GateResult } from '../scoring/gates.js';

const ca = 'DASH_CA_1';
// RELATIVE, not fixed: dashboardRows scopes to the active universe (snapshot <48h),
// so a hardcoded date turns this suite into a calendar time-bomb (bitten once already).
const ts = new Date(Date.now() - 3600_000); // 1h ago — safely inside the window
const walletAddr = 'ITEST_WALLET_DASH_1';
const walletTxSig = 'ITEST_SIG_DASH_1';

describe('dashboard queries (requires Postgres + migrations)', () => {
  beforeAll(async () => {
    await seedConfig();
    const db = getDb();
    await db.delete(walletEvents).where(eq(walletEvents.txSig, walletTxSig));
    await db.delete(wallets).where(eq(wallets.address, walletAddr));
    await db.delete(tokens).where(eq(tokens.ca, ca));
    await db.insert(tokens).values({ ca, name: 'Dash', symbol: 'DSH', imageUrl: 'https://img.example/dash.png' });
    await db.insert(tokenSnapshots).values({
      tokenCa: ca, ts, priceUsd: 1, mcap: 1_000_000, liquidityUsd: 120_000, volume24h: 1_200_000, txns24h: 200, source: 'dexscreener',
    });
    await db.insert(safetyChecks).values({
      tokenCa: ca, ts, lpLockedOrBurned: 'unknown', mintRevoked: 'pass', freezeRevoked: 'pass',
      honeypot: 'unknown', supplyConcentration: 'pass', top10HolderPct: 10, passed: false, failReasons: [],
    });
    await db.insert(wallets).values({ address: walletAddr, label: 'itest wallet', active: true });
    await db.insert(walletEvents).values({
      wallet: walletAddr, tokenCa: ca, ts, side: 'buy', solAmount: 1, tokenAmount: 100, txSig: walletTxSig,
    });
    const r = computeScore(
      { snapshot: { mcap: 1_000_000, liquidityUsd: 120_000, volume24h: 1_200_000 }, ageHours: 24,
        gate: { passed: false, complete: false, gates: { lp: 'unknown', mint: 'pass', freeze: 'pass', honeypot: 'unknown', supplyConcentration: 'pass' }, failReasons: [], top10HolderPct: 10 },
        narrativeScore: null },
      DEFAULT_V1_CONFIG,
    );
    await insertScore(ca, ts, r);
  });

  afterAll(async () => {
    const db = getDb();
    // FK-safe order: wallet_events references wallets, so events go first.
    await db.delete(walletEvents).where(eq(walletEvents.txSig, walletTxSig));
    await db.delete(wallets).where(eq(wallets.address, walletAddr));
    await db.delete(safetyChecks).where(eq(safetyChecks.tokenCa, ca));
    await db.delete(tokenSnapshots).where(eq(tokenSnapshots.tokenCa, ca));
    // score_history has FK to tokens; delete via cascade-safe order handled by test DB or manual:
    await getDb().execute(sql`DELETE FROM score_history WHERE token_ca = ${ca}`);
    await db.delete(tokens).where(eq(tokens.ca, ca));
    await closeDb();
  });

  it('returns a joined row with the latest score + snapshot + safety', async () => {
    const row = await tokenDetail(ca);
    expect(row).not.toBeNull();
    expect(row!.conviction).toBe(90);
    expect(row!.mcap).toBe(1_000_000);
    expect(row!.safetyPassed).toBe(false);
  });

  it('round-trips imageUrl, txns24h, and counts active tracked wallets', async () => {
    const row = await tokenDetail(ca);
    expect(row).not.toBeNull();
    expect(row!.imageUrl).toBe('https://img.example/dash.png');
    expect(row!.txns24h).toBe(200);
    expect(row!.trackedWallets).toBe(1);
  });

  it('dashboardRows includes the token ordered by conviction', async () => {
    const rows = (await dashboardRows()).filter((r) => r.ca === ca);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.conviction).toBe(90);
  });

  it('computes momentum6h from oldest-vs-latest score within 6h', async () => {
    const nowTs = new Date();
    const earlier = new Date(nowTs.getTime() - 3 * 3600_000); // inside the 6h window at run time
    const gate: GateResult = { passed: false, complete: false, gates: { lp: 'unknown', mint: 'pass', freeze: 'pass', honeypot: 'unknown', supplyConcentration: 'pass' }, failReasons: [], top10HolderPct: 10 };
    const older = computeScore(
      { snapshot: { mcap: 1_000_000, liquidityUsd: 20_000, volume24h: 100_000 }, ageHours: 20, gate, narrativeScore: null },
      DEFAULT_V1_CONFIG,
    );
    const newer = computeScore(
      { snapshot: { mcap: 1_000_000, liquidityUsd: 120_000, volume24h: 1_200_000 }, ageHours: 24, gate, narrativeScore: null },
      DEFAULT_V1_CONFIG,
    );
    await insertScore(ca, earlier, older);
    await insertScore(ca, nowTs, newer);
    const row = await tokenDetail(ca);
    expect(row!.momentum6h).not.toBeNull();
    expect(row!.momentum6h!).toBeGreaterThan(0); // newer (richer snapshot) scores higher than older
  });
});
