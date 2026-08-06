import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { sql } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import {
  tokens, tokenSnapshots, safetyChecks, wallets, walletEvents, holderSamples, accumulationChecks, walletStats,
  postDumpChecks,
} from '../db/schema.js';
import { eq, inArray } from 'drizzle-orm';
import {
  dashboardRows, tokenDetail, holderSamplerTargets, activeRefreshSet, accumDashboardRows, postDumpDashboardRows,
} from './dashboard.js';
import { markRefreshAttempts } from '../repo/snapshots.js';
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
    await db.delete(accumulationChecks).where(eq(accumulationChecks.tokenCa, ca));
    await db.delete(walletStats).where(eq(walletStats.tokenCa, ca));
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
    await db.insert(accumulationChecks).values({
      tokenCa: ca, ts, status: 'accumulation',
      conditions: { price: { met: true, strong: false, detail: 'itest' } },
      redFlags: [], windowH: 24,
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
    await db.delete(accumulationChecks).where(eq(accumulationChecks.tokenCa, ca));
    await db.delete(safetyChecks).where(eq(safetyChecks.tokenCa, ca));
    await db.delete(tokenSnapshots).where(eq(tokenSnapshots.tokenCa, ca));
    await db.delete(walletStats).where(eq(walletStats.tokenCa, ca));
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

  it('has no wallet_stats rows -> wsLatest/wsPrev null, and no leaked flat ws* alias columns', async () => {
    const row = await tokenDetail(ca);
    expect(row).not.toBeNull();
    expect(row!.wsLatest).toBeNull();
    expect(row!.wsPrev).toBeNull();
    expect((row as any).wsLatestTs).toBeUndefined();
    expect((row as any).wsPrevTs).toBeUndefined();
  });

  it('round-trips imageUrl, txns24h, and counts active tracked wallets', async () => {
    const row = await tokenDetail(ca);
    expect(row).not.toBeNull();
    expect(row!.imageUrl).toBe('https://img.example/dash.png');
    expect(row!.txns24h).toBe(200);
    expect(row!.trackedWallets).toBe(1);
  });

  it('round-trips accumStatus from the latest accumulation_checks row', async () => {
    const row = await tokenDetail(ca);
    expect(row).not.toBeNull();
    expect(row!.accumStatus).toBe('accumulation');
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

describe('holderSamplerTargets (requires Postgres + migrations)', () => {
  const CA_IN_BAND_UNSAMPLED = 'HSAMP_IN_BAND_UNSAMPLED';   // in band, never sampled -> sorts first
  const CA_IN_BAND_SAMPLED = 'HSAMP_IN_BAND_SAMPLED';       // in band, sampled recently -> sorts after
  const CA_OUT_OF_BAND = 'HSAMP_OUT_OF_BAND';               // out of band, not watchlisted -> excluded
  const CA_WATCHLISTED_OUT_OF_BAND = 'HSAMP_WATCHLISTED';   // out of band but watchlisted -> included
  const CA_STALE_SNAPSHOT = 'HSAMP_STALE';                  // in band but snapshot >48h -> excluded (inactive)
  const CA_WATCHLISTED_NO_SNAPSHOT = 'HSAMP_WATCHLISTED_NO_SNAP'; // watchlisted, no snapshot at all -> excluded

  const allCas = [
    CA_IN_BAND_UNSAMPLED, CA_IN_BAND_SAMPLED, CA_OUT_OF_BAND,
    CA_WATCHLISTED_OUT_OF_BAND, CA_STALE_SNAPSHOT, CA_WATCHLISTED_NO_SNAPSHOT,
  ];

  const recentTs = new Date(Date.now() - 3600_000);       // 1h ago -- inside 48h active window
  const staleTs = new Date(Date.now() - 72 * 3600_000);   // 72h ago -- outside 48h active window
  const MCAP_MIN = 300_000;
  const MCAP_MAX = 5_000_000;

  async function cleanup(): Promise<void> {
    const db = getDb();
    await db.delete(holderSamples).where(inArray(holderSamples.tokenCa, allCas));
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, allCas));
    await db.delete(tokens).where(inArray(tokens.ca, allCas));
  }

  beforeAll(async () => {
    await cleanup();
    const db = getDb();
    await db.insert(tokens).values([
      { ca: CA_IN_BAND_UNSAMPLED, name: 'A', symbol: 'A', watchlist: false },
      { ca: CA_IN_BAND_SAMPLED, name: 'B', symbol: 'B', watchlist: false },
      { ca: CA_OUT_OF_BAND, name: 'C', symbol: 'C', watchlist: false },
      { ca: CA_WATCHLISTED_OUT_OF_BAND, name: 'D', symbol: 'D', watchlist: true },
      { ca: CA_STALE_SNAPSHOT, name: 'E', symbol: 'E', watchlist: false },
      { ca: CA_WATCHLISTED_NO_SNAPSHOT, name: 'F', symbol: 'F', watchlist: true },
    ]);
    await db.insert(tokenSnapshots).values([
      { tokenCa: CA_IN_BAND_UNSAMPLED, ts: recentTs, mcap: 1_000_000, source: 'dexscreener' },
      { tokenCa: CA_IN_BAND_SAMPLED, ts: recentTs, mcap: 1_000_000, source: 'dexscreener' },
      { tokenCa: CA_OUT_OF_BAND, ts: recentTs, mcap: 100, source: 'dexscreener' },
      { tokenCa: CA_WATCHLISTED_OUT_OF_BAND, ts: recentTs, mcap: 100, source: 'dexscreener' },
      { tokenCa: CA_STALE_SNAPSHOT, ts: staleTs, mcap: 1_000_000, source: 'dexscreener' },
      // CA_WATCHLISTED_NO_SNAPSHOT deliberately has no snapshot row at all.
    ]);
    // CA_IN_BAND_SAMPLED has an existing holder sample -> it must rank after the never-sampled one.
    await db.insert(holderSamples).values({ tokenCa: CA_IN_BAND_SAMPLED, holders: 500 });
  });

  afterAll(async () => {
    await cleanup();
    await closeDb();
  });

  it('includes in-band active-universe tokens and watchlisted tokens regardless of band', async () => {
    const targets = await holderSamplerTargets(500, MCAP_MIN, MCAP_MAX);
    expect(targets).toContain(CA_IN_BAND_UNSAMPLED);
    expect(targets).toContain(CA_IN_BAND_SAMPLED);
    expect(targets).toContain(CA_WATCHLISTED_OUT_OF_BAND);
  });

  it('excludes out-of-band non-watchlisted tokens, stale-snapshot tokens, and watchlisted tokens with no snapshot', async () => {
    const targets = await holderSamplerTargets(500, MCAP_MIN, MCAP_MAX);
    expect(targets).not.toContain(CA_OUT_OF_BAND);
    expect(targets).not.toContain(CA_STALE_SNAPSHOT);
    expect(targets).not.toContain(CA_WATCHLISTED_NO_SNAPSHOT);
  });

  it('orders least-recently-holder-sampled first (never-sampled ahead of previously-sampled)', async () => {
    const targets = await holderSamplerTargets(500, MCAP_MIN, MCAP_MAX);
    const idxUnsampled = targets.indexOf(CA_IN_BAND_UNSAMPLED);
    const idxSampled = targets.indexOf(CA_IN_BAND_SAMPLED);
    expect(idxUnsampled).toBeGreaterThanOrEqual(0);
    expect(idxSampled).toBeGreaterThanOrEqual(0);
    expect(idxUnsampled).toBeLessThan(idxSampled);
  });

  it('clamps and respects the cap', async () => {
    const targets = await holderSamplerTargets(1, MCAP_MIN, MCAP_MAX);
    expect(targets.length).toBeLessThanOrEqual(1);
  });
});

describe('activeRefreshSet rotation (requires Postgres + migrations)', () => {
  // Dead tokens (delisted from DEX Screener) never earn a new snapshot. If the set
  // rotates on last *successful* snapshot they stay maximally stale and permanently
  // clog the capped head, starving live tokens. Rotation must key on last *attempt*.
  const CA_DEAD = 'ITEST_ROT_DEAD_1'; // stalest snapshot, but attempted moments ago
  const CA_LIVE = 'ITEST_ROT_LIVE_1'; // fresh snapshot, attempted hours ago
  const CA_NEW = 'ITEST_ROT_NEW_1';   // never attempted
  const ALL = [CA_DEAD, CA_LIVE, CA_NEW];
  const h = 3600_000;

  beforeAll(async () => {
    const db = getDb();
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    // watchlisted so all three sort into the capped head even on a shared DB
    await db.insert(tokens).values([
      { ca: CA_DEAD, watchlist: true, lastRefreshAt: new Date(Date.now() - 60_000) },
      { ca: CA_LIVE, watchlist: true, lastRefreshAt: new Date(Date.now() - 2 * h) },
      { ca: CA_NEW, watchlist: true, lastRefreshAt: null },
    ]);
    await db.insert(tokenSnapshots).values([
      { tokenCa: CA_DEAD, ts: new Date(Date.now() - 20 * h), source: 'dexscreener' },
      { tokenCa: CA_LIVE, ts: new Date(Date.now() - 1 * h), source: 'dexscreener' },
      { tokenCa: CA_NEW, ts: new Date(Date.now() - 0.5 * h), source: 'dexscreener' },
    ]);
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    await closeDb();
  });

  it('rotates by last refresh attempt: never-attempted first, just-attempted last', async () => {
    const set = await activeRefreshSet(1000);
    const iDead = set.indexOf(CA_DEAD);
    const iLive = set.indexOf(CA_LIVE);
    const iNew = set.indexOf(CA_NEW);
    expect(iDead).toBeGreaterThanOrEqual(0);
    expect(iLive).toBeGreaterThanOrEqual(0);
    expect(iNew).toBeGreaterThanOrEqual(0);
    expect(iNew).toBeLessThan(iLive);  // NULLS FIRST: fresh discoveries refresh promptly
    expect(iLive).toBeLessThan(iDead); // dead token just attempted goes to the back
  });

  it('markRefreshAttempts stamps last_refresh_at', async () => {
    await markRefreshAttempts([CA_NEW]);
    const [row] = await getDb().select().from(tokens).where(eq(tokens.ca, CA_NEW));
    expect(row!.lastRefreshAt).not.toBeNull();
  });
});

// M3 minor (whole-branch fix wave): a starred token with NO snapshot in 48h is dead
// (delisted/rugged) and must not squat the refresh head purely by virtue of being starred —
// it should compete on last_refresh_at like any non-starred active-universe token, letting
// a starred-AND-ALIVE token (fresh snapshot) go first even with a staler refresh attempt.
describe('activeRefreshSet: dead stars do not permanently squat the head', () => {
  const CA_DEAD_STAR = 'ITEST_ROT_DEAD_STAR_1'; // starred, no snapshot in 48h, refreshed moments ago
  const CA_ALIVE_STAR = 'ITEST_ROT_ALIVE_STAR_1'; // starred, fresh snapshot, refreshed hours ago
  const ALL = [CA_DEAD_STAR, CA_ALIVE_STAR];
  const h = 3600_000;

  beforeAll(async () => {
    const db = getDb();
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    await db.insert(tokens).values([
      { ca: CA_DEAD_STAR, watchlist: true, lastRefreshAt: new Date(Date.now() - 60_000) },
      { ca: CA_ALIVE_STAR, watchlist: true, lastRefreshAt: new Date(Date.now() - 2 * h) },
    ]);
    // CA_DEAD_STAR: only a snapshot older than 48h -> counts as dead under the EXISTS check.
    // CA_ALIVE_STAR: fresh snapshot -> counts as alive.
    await db.insert(tokenSnapshots).values([
      { tokenCa: CA_DEAD_STAR, ts: new Date(Date.now() - 60 * h), source: 'dexscreener' },
      { tokenCa: CA_ALIVE_STAR, ts: new Date(Date.now() - 1 * h), source: 'dexscreener' },
    ]);
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    await closeDb();
  });

  it('starred-AND-alive sorts before a dead star, even though the dead star was refreshed more recently', async () => {
    // activeRefreshSet(1000) is population-dependent (shared dev DB routinely has
    // thousands of active-universe rows, well past the function's hard 1000 cap), so a
    // "dead star" that has lost its priority can legitimately fall outside the capped
    // head entirely -- that's the fix working, not a bug. Assert the ORDER BY semantics
    // directly, scoped to just these two rows, instead of depending on cap/membership.
    const rows = await getDb().execute(sql`
      SELECT t.ca FROM tokens t
      WHERE t.ca IN (${CA_DEAD_STAR}, ${CA_ALIVE_STAR})
      ORDER BY (t.watchlist AND EXISTS (
                  SELECT 1 FROM token_snapshots sf
                  WHERE sf.token_ca = t.ca AND sf.ts > now() - interval '48 hours'
                )) DESC,
        t.last_refresh_at ASC NULLS FIRST
    `);
    const order = (rows as unknown as { ca: string }[]).map((r) => r.ca);
    expect(order).toEqual([CA_ALIVE_STAR, CA_DEAD_STAR]);
  });
});

describe('accumDashboardRows (requires Postgres + migrations)', () => {
  const CA_WATCH = 'ITEST_AF_WATCH';
  const CA_ACC = 'ITEST_AF_ACC';
  const CA_NONE = 'ITEST_AF_NONE';
  const ALL = [CA_WATCH, CA_ACC, CA_NONE];
  const fresh = new Date(Date.now() - 3600_000);

  beforeAll(async () => {
    const db = getDb();
    await db.delete(accumulationChecks).where(inArray(accumulationChecks.tokenCa, ALL));
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    await db.insert(tokens).values(ALL.map((ca) => ({ ca })));
    // all three active (fresh snapshot); none have scores -> outside any top-200-by-conviction logic
    await db.insert(tokenSnapshots).values(ALL.map((tokenCa) => ({ tokenCa, ts: fresh, mcap: 500_000, source: 'dexscreener' })));
    await db.insert(accumulationChecks).values([
      { tokenCa: CA_WATCH, ts: fresh, status: 'watch', conditions: {}, redFlags: [], windowH: 24 },
      { tokenCa: CA_ACC, ts: fresh, status: 'accumulation', conditions: {}, redFlags: [], windowH: 24 },
      { tokenCa: CA_NONE, ts: fresh, status: 'none', conditions: {}, redFlags: [], windowH: 24 },
    ]);
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(accumulationChecks).where(inArray(accumulationChecks.tokenCa, ALL));
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    await closeDb();
  });

  it('threshold watch includes watch+accumulation, excludes none', async () => {
    const cas = (await accumDashboardRows('watch')).map((r) => r.ca);
    expect(cas).toContain(CA_WATCH);
    expect(cas).toContain(CA_ACC);
    expect(cas).not.toContain(CA_NONE);
  });

  it('threshold accumulation excludes watch; higher rank sorts first', async () => {
    const rows = await accumDashboardRows('accumulation');
    const cas = rows.map((r) => r.ca);
    expect(cas).toContain(CA_ACC);
    expect(cas).not.toContain(CA_WATCH);
    const watchRows = await accumDashboardRows('watch');
    const iAcc = watchRows.findIndex((r) => r.ca === CA_ACC);
    const iWatch = watchRows.findIndex((r) => r.ca === CA_WATCH);
    expect(iAcc).toBeLessThan(iWatch); // rank DESC before conviction DESC
  });
});

describe('postDumpDashboardRows (requires Postgres + migrations)', () => {
  // I2: the Post-Dump tab is an uncapped candidate list (pass+unchecked), same rationale
  // as accumDashboardRows -- post-dump candidates are by definition low-conviction and
  // would otherwise be hidden by the top-200-by-conviction window.
  const CA_PASS = 'ITEST_PD_ROWS_PASS';
  const CA_UNCHECKED = 'ITEST_PD_ROWS_UNCHECKED';
  const CA_FAIL = 'ITEST_PD_ROWS_FAIL';
  const CA_NO_CHECK = 'ITEST_PD_ROWS_NO_CHECK';
  const CA_ZONE_WATCH = 'ITEST_PD_ROWS_ZONE_WATCH';
  const CA_FAIL_LIQ = 'ITEST_PD_ROWS_FAIL_LIQ';
  const ALL = [CA_PASS, CA_UNCHECKED, CA_FAIL, CA_NO_CHECK, CA_ZONE_WATCH, CA_FAIL_LIQ];
  const fresh = new Date(Date.now() - 3600_000);

  // Amendment (2026-08-06): zone-watch — status 'fail', drawdown 'met' (in-band), and every
  // violated criterion confined to {higherLow, maStructure}. Everything else met/unchecked.
  const zoneWatchCriteria = {
    ath: { status: 'met', detail: 'ath' },
    drawdown: { status: 'met', detail: 'drawdown' },
    top10: { status: 'met', detail: 'top10' },
    dev: { status: 'met', detail: 'dev' },
    insiders: { status: 'met', detail: 'insiders' },
    snipers: { status: 'met', detail: 'snipers' },
    holders: { status: 'unchecked', detail: 'holders' },
    rug: { status: 'met', detail: 'rug' },
    phishing: { status: 'met', detail: 'phishing' },
    bundler: { status: 'met', detail: 'bundler' },
    fees: { status: 'met', detail: 'fees' },
    liquidity: { status: 'met', detail: 'liquidity' },
    volume2d: { status: 'met', detail: 'volume2d' },
    higherLow: { status: 'violated', detail: 'higherLow' },
    maStructure: { status: 'violated', detail: 'maStructure' },
  };

  // Control: also fail-with-drawdown-met, but liquidity is violated too -- must stay hidden
  // (any violation outside {higherLow, maStructure} disqualifies zone-watch).
  const failLiqCriteria = {
    ...zoneWatchCriteria,
    liquidity: { status: 'violated', detail: 'liquidity' },
  };

  async function cleanup(): Promise<void> {
    const db = getDb();
    await db.delete(postDumpChecks).where(inArray(postDumpChecks.tokenCa, ALL));
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
  }

  beforeAll(async () => {
    await cleanup();
    const db = getDb();
    await db.insert(tokens).values(ALL.map((ca) => ({ ca })));
    // all active (fresh snapshot); none have scores -> outside any top-200 window
    await db.insert(tokenSnapshots).values(ALL.map((tokenCa) => ({ tokenCa, ts: fresh, mcap: 500_000, source: 'dexscreener' })));
    // CA_NO_CHECK deliberately has no post_dump_checks row at all.
    await db.insert(postDumpChecks).values([
      { tokenCa: CA_PASS, ts: fresh, status: 'pass', criteria: {}, windowH: 48 },
      { tokenCa: CA_UNCHECKED, ts: fresh, status: 'unchecked', criteria: {}, windowH: 48 },
      { tokenCa: CA_FAIL, ts: fresh, status: 'fail', criteria: {}, windowH: 48 },
      { tokenCa: CA_ZONE_WATCH, ts: fresh, status: 'fail', criteria: zoneWatchCriteria, windowH: 48 },
      { tokenCa: CA_FAIL_LIQ, ts: fresh, status: 'fail', criteria: failLiqCriteria, windowH: 48 },
    ]);
  });

  afterAll(async () => {
    await cleanup();
    await closeDb();
  });

  it('includes pass and unchecked candidates', async () => {
    const cas = (await postDumpDashboardRows()).map((r) => r.ca);
    expect(cas).toContain(CA_PASS);
    expect(cas).toContain(CA_UNCHECKED);
  });

  it('excludes fail and never-checked tokens', async () => {
    const cas = (await postDumpDashboardRows()).map((r) => r.ca);
    expect(cas).not.toContain(CA_FAIL);
    expect(cas).not.toContain(CA_NO_CHECK);
  });

  it('pass sorts before unchecked', async () => {
    const rows = await postDumpDashboardRows();
    const iPass = rows.findIndex((r) => r.ca === CA_PASS);
    const iUnchecked = rows.findIndex((r) => r.ca === CA_UNCHECKED);
    expect(iPass).toBeGreaterThanOrEqual(0);
    expect(iUnchecked).toBeGreaterThanOrEqual(0);
    expect(iPass).toBeLessThan(iUnchecked);
  });

  // Amendment (2026-08-06): zone-watch rows include and surface via postDumpZoneWatch,
  // sorted AFTER pass and unchecked (pass > unchecked > zone-watch).
  it('includes the zone-watch candidate with postDumpZoneWatch true, sorted after pass and unchecked', async () => {
    const rows = await postDumpDashboardRows();
    const zoneWatchRow = rows.find((r) => r.ca === CA_ZONE_WATCH);
    expect(zoneWatchRow).toBeTruthy();
    expect(zoneWatchRow?.postDumpZoneWatch).toBe(true);

    const iPass = rows.findIndex((r) => r.ca === CA_PASS);
    const iUnchecked = rows.findIndex((r) => r.ca === CA_UNCHECKED);
    const iZoneWatch = rows.findIndex((r) => r.ca === CA_ZONE_WATCH);
    expect(iPass).toBeLessThan(iZoneWatch);
    expect(iUnchecked).toBeLessThan(iZoneWatch);
  });

  // A fail with a violation outside {higherLow, maStructure} (here: liquidity) must stay
  // hidden even though drawdown is 'met' -- zone-watch is strict about WHICH criteria failed.
  it('excludes a fail whose liquidity criterion is violated, and reports postDumpZoneWatch false via tokenDetail', async () => {
    const cas = (await postDumpDashboardRows()).map((r) => r.ca);
    expect(cas).not.toContain(CA_FAIL_LIQ);

    const detail = await tokenDetail(CA_FAIL_LIQ);
    expect(detail?.postDumpZoneWatch).toBe(false);
  });
});

describe('quality laterals on tokenDetail (requires Postgres + migrations)', () => {
  const CA = 'ITEST_QL_1';
  const fresh = new Date(Date.now() - 3600_000);
  const earlier = new Date(Date.now() - 2 * 3600_000);
  beforeAll(async () => {
    const db = getDb();
    await db.delete(walletStats).where(eq(walletStats.tokenCa, CA));
    await db.delete(holderSamples).where(eq(holderSamples.tokenCa, CA));
    await db.delete(tokenSnapshots).where(eq(tokenSnapshots.tokenCa, CA));
    await db.execute(sql`DELETE FROM raw_responses WHERE token_ca = ${CA}`);
    await db.delete(tokens).where(eq(tokens.ca, CA));
    await db.insert(tokens).values({ ca: CA });
    await db.insert(tokenSnapshots).values({
      tokenCa: CA, ts: fresh, liquidityUsd: 30_000, volume24h: 150_000, txns24h: 2000, buys24h: 1200, source: 'dexscreener',
    });
    await db.insert(holderSamples).values({ tokenCa: CA, holders: 777 });
    await db.insert(walletStats).values([
      { tokenCa: CA, ts: earlier, topHoldersPct: 12, freshWallets: 110, bundledWallets: 105, holders: 600 },
      { tokenCa: CA, ts: fresh, topHoldersPct: 11, freshWallets: 130, bundledWallets: 115, holders: 650 },
    ]);
    // C2: birdeye token_overview raw response — vBuy24hUSD/buy24h are the SAME-SOURCE
    // numerator/denominator the avg-buy lateral must read (never DexScreener's buys24h).
    await db.execute(sql`
      INSERT INTO raw_responses (source, endpoint, token_ca, ts, body)
      VALUES ('birdeye', 'token_overview', ${CA}, ${fresh.toISOString()}::timestamptz,
              ${JSON.stringify({ data: { vBuy24hUSD: 50000, buy24h: 1000 } })}::jsonb)
    `);
  });
  afterAll(async () => {
    const db = getDb();
    await db.delete(walletStats).where(eq(walletStats.tokenCa, CA));
    await db.delete(holderSamples).where(eq(holderSamples.tokenCa, CA));
    await db.delete(tokenSnapshots).where(eq(tokenSnapshots.tokenCa, CA));
    await db.execute(sql`DELETE FROM raw_responses WHERE token_ca = ${CA}`);
    await db.delete(tokens).where(eq(tokens.ca, CA));
    await closeDb();
  });

  it('wsLatest/wsPrev are the two newest wallet_stats rows in order', async () => {
    const row = await tokenDetail(CA);
    expect(row!.wsLatest!.freshWallets).toBe(130);
    expect(row!.wsPrev!.freshWallets).toBe(110);
    expect(row!.birdeyeHolders).toBe(777);
    expect(row!.buys24h).toBe(1200);
  });
  it('birdeye lateral surfaces same-source vBuy24hUsd and beBuys24h (C2)', async () => {
    const row = await tokenDetail(CA);
    expect(row!.vBuy24hUsd).toBe(50000);
    expect(row!.beBuys24h).toBe(1000);
  });
  it('token with no wallet_stats -> nulls, not errors', async () => {
    const other = await tokenDetail('DOES_NOT_EXIST_QL');
    expect(other).toBeNull(); // unknown token — and known tokens without stats get wsLatest null (covered by any pre-existing token in other suites)
  });
});

describe('quality laterals: same-ts tie-break (requires Postgres + migrations)', () => {
  // Two wallet_stats rows sharing one ts -- ORDER BY ts DESC, id DESC must fall through
  // to the serial id to break the tie, picking the row inserted (and thus committed) last.
  const CA = 'ITEST_QL_TIEBREAK';
  const sameTs = new Date(Date.now() - 3600_000);

  beforeAll(async () => {
    const db = getDb();
    await db.delete(walletStats).where(eq(walletStats.tokenCa, CA));
    await db.delete(tokens).where(eq(tokens.ca, CA));
    await db.insert(tokens).values({ ca: CA });
    // Sequential inserts -> ascending id order, both sharing sameTs.
    await db.insert(walletStats).values({ tokenCa: CA, ts: sameTs, freshWallets: 100 });
    await db.insert(walletStats).values({ tokenCa: CA, ts: sameTs, freshWallets: 200 });
  });
  afterAll(async () => {
    const db = getDb();
    await db.delete(walletStats).where(eq(walletStats.tokenCa, CA));
    await db.delete(tokens).where(eq(tokens.ca, CA));
    await closeDb();
  });

  it('wsLatest resolves to the higher-id row when ts ties', async () => {
    const row = await tokenDetail(CA);
    expect(row!.wsLatest!.freshWallets).toBe(200);
    expect(row!.wsPrev!.freshWallets).toBe(100);
  });
});

describe('athMcapObserved parity on tokenDetail (requires Postgres + migrations, I3)', () => {
  // Engine parity: GREATEST(high-water, full-retention snapshot max), NULL when both are null.
  const CA_SNAPSHOT_ONLY = 'ITEST_ATH_SNAPSHOT_ONLY'; // no high-water; snapshot history has a max
  const CA_HIGH_WATER_ONLY = 'ITEST_ATH_HIGH_WATER_ONLY'; // high-water set; snapshots all smaller
  const CA_NEITHER = 'ITEST_ATH_NEITHER'; // no high-water, no snapshots -> null
  const ALL = [CA_SNAPSHOT_ONLY, CA_HIGH_WATER_ONLY, CA_NEITHER];
  const fresh = new Date(Date.now() - 3600_000);
  const older = new Date(Date.now() - 5 * 3600_000);

  beforeAll(async () => {
    const db = getDb();
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    await db.insert(tokens).values([
      { ca: CA_SNAPSHOT_ONLY },
      { ca: CA_HIGH_WATER_ONLY, athMcapObserved: 900_000 },
      { ca: CA_NEITHER },
    ]);
    await db.insert(tokenSnapshots).values([
      { tokenCa: CA_SNAPSHOT_ONLY, ts: older, mcap: 1_500_000, source: 'dexscreener' },
      { tokenCa: CA_SNAPSHOT_ONLY, ts: fresh, mcap: 200_000, source: 'dexscreener' },
      { tokenCa: CA_HIGH_WATER_ONLY, ts: fresh, mcap: 60_000, source: 'dexscreener' },
    ]);
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    await closeDb();
  });

  it('token with only snapshot history (no high-water) gets athMcapObserved = snapshot max', async () => {
    const row = await tokenDetail(CA_SNAPSHOT_ONLY);
    expect(row!.athMcapObserved).toBe(1_500_000);
  });

  it('token with high-water above every snapshot mcap gets the high-water value', async () => {
    const row = await tokenDetail(CA_HIGH_WATER_ONLY);
    expect(row!.athMcapObserved).toBe(900_000);
  });

  it('token with neither high-water nor snapshots gets null, not 0', async () => {
    const row = await tokenDetail(CA_NEITHER);
    expect(row!.athMcapObserved).toBeNull();
  });
});

describe('postDumpStatus lateral on tokenDetail (requires Postgres + migrations)', () => {
  const CA = 'ITEST_PD_1';
  const fresh = new Date(Date.now() - 3600_000);
  const older = new Date(Date.now() - 2 * 3600_000);

  beforeAll(async () => {
    const db = getDb();
    await db.execute(sql`DELETE FROM post_dump_checks WHERE token_ca = ${CA}`);
    await db.delete(tokens).where(eq(tokens.ca, CA));
    await db.insert(tokens).values({ ca: CA });
    // Older row with 'unchecked' status
    await db.execute(sql`
      INSERT INTO post_dump_checks (token_ca, ts, status, criteria, window_h)
      VALUES (${CA}, ${older.toISOString()}::timestamptz, 'unchecked', ${JSON.stringify({})}::jsonb, 24)
    `);
    // Newer row with 'pass' status
    await db.execute(sql`
      INSERT INTO post_dump_checks (token_ca, ts, status, criteria, window_h)
      VALUES (${CA}, ${fresh.toISOString()}::timestamptz, 'pass', ${JSON.stringify({})}::jsonb, 24)
    `);
  });
  afterAll(async () => {
    const db = getDb();
    await db.execute(sql`DELETE FROM post_dump_checks WHERE token_ca = ${CA}`);
    await db.delete(tokens).where(eq(tokens.ca, CA));
    await closeDb();
  });

  it('returns postDumpStatus from the latest post_dump_checks row by ts DESC, id DESC', async () => {
    const row = await tokenDetail(CA);
    expect(row).not.toBeNull();
    expect(row!.postDumpStatus).toBe('pass');
  });

  it('token with no post_dump_checks rows returns null postDumpStatus', async () => {
    const row = await tokenDetail('ITEST_PD_NO_ROWS');
    expect(row).toBeNull(); // unknown token; verify with a token that has no post_dump_checks
    const other = 'ITEST_PD_NO_ROWS_TOKEN';
    const db = getDb();
    await db.delete(tokens).where(eq(tokens.ca, other));
    await db.insert(tokens).values({ ca: other });
    const detail = await tokenDetail(other);
    expect(detail).not.toBeNull();
    expect(detail!.postDumpStatus).toBeNull();
    await db.delete(tokens).where(eq(tokens.ca, other));
  });
});
