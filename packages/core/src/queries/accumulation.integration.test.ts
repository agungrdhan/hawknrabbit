import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { inArray } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import {
  tokens, tokenSnapshots, holderSamples, safetyChecks, wallets, walletEvents, accumulationChecks,
} from '../db/schema.js';
import {
  accumulationTargets, accumulationSeries, latestAccumStatuses, recentAccumTransitions,
  latestAccumulationCheck,
} from './accumulation.js';
import { insertAccumulationCheck } from '../repo/accumulation.js';
import type { AccumulationResult, AccumCondition } from '../scoring/accumulation.js';

// RELATIVE, not fixed: both accumulationTargets (48h active-window) and accumulationSeries
// (now()-windowH) key off "now" -- a hardcoded date would drift out of every window as real
// time passes (dashboard.integration.test.ts got bitten by exactly this once already).
const recentTs = (hoursAgo: number) => new Date(Date.now() - hoursAgo * 3_600_000);

describe('accumulationTargets (requires Postgres + migrations)', () => {
  const CA_IN_BAND_UNCHECKED = 'ACCQ_IN_BAND_UNCHECKED';   // in band, never checked -> sorts first
  const CA_IN_BAND_CHECKED = 'ACCQ_IN_BAND_CHECKED';       // in band, checked recently -> sorts after
  const CA_OUT_OF_BAND = 'ACCQ_OUT_OF_BAND';               // out of band, not watchlisted -> excluded
  const CA_WATCHLISTED_OUT_OF_BAND = 'ACCQ_WATCHLISTED';   // out of band but watchlisted -> included
  const CA_STALE_SNAPSHOT = 'ACCQ_STALE';                  // in band but snapshot >48h -> excluded (inactive)
  const CA_WATCHLISTED_NO_SNAPSHOT = 'ACCQ_WATCHLISTED_NO_SNAP'; // watchlisted, no snapshot -> excluded

  const allCas = [
    CA_IN_BAND_UNCHECKED, CA_IN_BAND_CHECKED, CA_OUT_OF_BAND,
    CA_WATCHLISTED_OUT_OF_BAND, CA_STALE_SNAPSHOT, CA_WATCHLISTED_NO_SNAPSHOT,
  ];

  const MCAP_MIN = 300_000;
  const MCAP_MAX = 5_000_000;

  async function cleanup(): Promise<void> {
    const db = getDb();
    await db.delete(accumulationChecks).where(inArray(accumulationChecks.tokenCa, allCas));
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, allCas));
    await db.delete(tokens).where(inArray(tokens.ca, allCas));
  }

  beforeAll(async () => {
    await cleanup();
    const db = getDb();
    await db.insert(tokens).values([
      { ca: CA_IN_BAND_UNCHECKED, name: 'A', symbol: 'A', watchlist: false },
      { ca: CA_IN_BAND_CHECKED, name: 'B', symbol: 'B', watchlist: false },
      { ca: CA_OUT_OF_BAND, name: 'C', symbol: 'C', watchlist: false },
      { ca: CA_WATCHLISTED_OUT_OF_BAND, name: 'D', symbol: 'D', watchlist: true },
      { ca: CA_STALE_SNAPSHOT, name: 'E', symbol: 'E', watchlist: false },
      { ca: CA_WATCHLISTED_NO_SNAPSHOT, name: 'F', symbol: 'F', watchlist: true },
    ]);
    await db.insert(tokenSnapshots).values([
      { tokenCa: CA_IN_BAND_UNCHECKED, ts: recentTs(1), mcap: 1_000_000, source: 'dexscreener' },
      { tokenCa: CA_IN_BAND_CHECKED, ts: recentTs(1), mcap: 1_000_000, source: 'dexscreener' },
      { tokenCa: CA_OUT_OF_BAND, ts: recentTs(1), mcap: 100, source: 'dexscreener' },
      { tokenCa: CA_WATCHLISTED_OUT_OF_BAND, ts: recentTs(1), mcap: 100, source: 'dexscreener' },
      { tokenCa: CA_STALE_SNAPSHOT, ts: recentTs(72), mcap: 1_000_000, source: 'dexscreener' },
      // CA_WATCHLISTED_NO_SNAPSHOT deliberately has no snapshot row at all.
    ]);
    // CA_IN_BAND_CHECKED has an existing accumulation check -> must rank after the never-checked one.
    await db.insert(accumulationChecks).values({
      tokenCa: CA_IN_BAND_CHECKED, status: 'none', conditions: {}, redFlags: [], windowH: 24,
    });
  });

  afterAll(async () => {
    await cleanup();
  });

  it('includes in-band active-universe tokens and watchlisted tokens regardless of band', async () => {
    const targets = await accumulationTargets(500, MCAP_MIN, MCAP_MAX);
    expect(targets).toContain(CA_IN_BAND_UNCHECKED);
    expect(targets).toContain(CA_IN_BAND_CHECKED);
    expect(targets).toContain(CA_WATCHLISTED_OUT_OF_BAND);
  });

  it('excludes out-of-band non-watchlisted, stale-snapshot, and watchlisted-no-snapshot tokens', async () => {
    const targets = await accumulationTargets(500, MCAP_MIN, MCAP_MAX);
    expect(targets).not.toContain(CA_OUT_OF_BAND);
    expect(targets).not.toContain(CA_STALE_SNAPSHOT);
    expect(targets).not.toContain(CA_WATCHLISTED_NO_SNAPSHOT);
  });

  it('orders least-recently-checked first (never-checked ahead of previously-checked)', async () => {
    const targets = await accumulationTargets(500, MCAP_MIN, MCAP_MAX);
    const idxUnchecked = targets.indexOf(CA_IN_BAND_UNCHECKED);
    const idxChecked = targets.indexOf(CA_IN_BAND_CHECKED);
    expect(idxUnchecked).toBeGreaterThanOrEqual(0);
    expect(idxChecked).toBeGreaterThanOrEqual(0);
    expect(idxUnchecked).toBeLessThan(idxChecked);
  });

  it('clamps and respects the cap', async () => {
    const targets = await accumulationTargets(1, MCAP_MIN, MCAP_MAX);
    expect(targets.length).toBeLessThanOrEqual(1);
  });
});

describe('accumulationSeries (requires Postgres + migrations)', () => {
  const CA = 'ACCQ_SERIES_1';
  const WALLET = 'ACCQ_SERIES_WALLET';
  const WALLET_INACTIVE = 'ACCQ_SERIES_WALLET_INACTIVE';
  const SIG_BUY = 'ACCQ_SERIES_SIG_BUY';
  const SIG_SELL = 'ACCQ_SERIES_SIG_SELL';
  const SIG_OUTSIDE = 'ACCQ_SERIES_SIG_OUTSIDE';
  const SIG_INACTIVE = 'ACCQ_SERIES_SIG_INACTIVE';

  async function cleanup(): Promise<void> {
    const db = getDb();
    await db.delete(walletEvents).where(
      inArray(walletEvents.txSig, [SIG_BUY, SIG_SELL, SIG_OUTSIDE, SIG_INACTIVE]),
    );
    await db.delete(wallets).where(inArray(wallets.address, [WALLET, WALLET_INACTIVE]));
    await db.delete(safetyChecks).where(inArray(safetyChecks.tokenCa, [CA]));
    await db.delete(holderSamples).where(inArray(holderSamples.tokenCa, [CA]));
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, [CA]));
    await db.delete(tokens).where(inArray(tokens.ca, [CA]));
  }

  beforeAll(async () => {
    await cleanup();
    const db = getDb();
    await db.insert(tokens).values({ ca: CA, name: 'Series', symbol: 'SER' });
    await db.insert(tokenSnapshots).values([
      { tokenCa: CA, ts: recentTs(20), priceUsd: 1, liquidityUsd: 10_000, volume24h: 5_000, buys24h: 10, sells24h: 4, source: 'dexscreener' },
      { tokenCa: CA, ts: recentTs(5), priceUsd: 1.2, liquidityUsd: 11_000, volume24h: 6_000, buys24h: 15, sells24h: 5, source: 'dexscreener' },
      // Outside the 24h window entirely -- must not appear in the series.
      { tokenCa: CA, ts: recentTs(30), priceUsd: 99, liquidityUsd: 99, volume24h: 99, buys24h: 99, sells24h: 99, source: 'dexscreener' },
    ]);
    await db.insert(holderSamples).values([
      { tokenCa: CA, ts: recentTs(20), holders: 100 },
      { tokenCa: CA, ts: recentTs(5), holders: 110 },
      { tokenCa: CA, ts: recentTs(30), holders: 1 }, // outside window
    ]);
    await db.insert(safetyChecks).values([
      { tokenCa: CA, ts: recentTs(20), lpLockedOrBurned: 'pass', mintRevoked: 'pass', freezeRevoked: 'pass', honeypot: 'pass', supplyConcentration: 'pass', top10HolderPct: 25, passed: true, failReasons: [] },
      { tokenCa: CA, ts: recentTs(5), lpLockedOrBurned: 'pass', mintRevoked: 'pass', freezeRevoked: 'pass', honeypot: 'pass', supplyConcentration: 'pass', top10HolderPct: 22, passed: true, failReasons: [] },
      // top10_holder_pct null -- must be excluded regardless of window.
      { tokenCa: CA, ts: recentTs(4), lpLockedOrBurned: 'pass', mintRevoked: 'pass', freezeRevoked: 'pass', honeypot: 'pass', supplyConcentration: 'pass', top10HolderPct: null, passed: true, failReasons: [] },
    ]);
    await db.insert(wallets).values([
      { address: WALLET, label: 'active', active: true },
      { address: WALLET_INACTIVE, label: 'inactive', active: false },
    ]);
    await db.insert(walletEvents).values([
      { wallet: WALLET, tokenCa: CA, ts: recentTs(10), side: 'buy', solAmount: 2, tokenAmount: 100, txSig: SIG_BUY },
      { wallet: WALLET, tokenCa: CA, ts: recentTs(3), side: 'sell', solAmount: 1, tokenAmount: 40, txSig: SIG_SELL },
      // Outside the 24h windowH -- must not count toward buyClips/topWalletSells.
      { wallet: WALLET, tokenCa: CA, ts: recentTs(30), side: 'buy', solAmount: 5, tokenAmount: 200, txSig: SIG_OUTSIDE },
      // Inactive wallet -- must be excluded entirely.
      { wallet: WALLET_INACTIVE, tokenCa: CA, ts: recentTs(10), side: 'buy', solAmount: 9, tokenAmount: 900, txSig: SIG_INACTIVE },
    ]);
  });

  afterAll(async () => {
    await cleanup();
    await closeDb();
  });

  it('windows points/holders/top10Pct to now()-windowH, ascending, and applies the safety non-null filter', async () => {
    const series = await accumulationSeries(CA, 24);

    expect(series.points.map((p) => p.price)).toEqual([1, 1.2]);
    expect(series.points[0]!.buys).toBe(10);
    expect(series.points[0]!.sells).toBe(4);
    // Ascending by ts.
    expect(series.points[0]!.ts.getTime()).toBeLessThan(series.points[1]!.ts.getTime());

    expect(series.holders.map((h) => h.holders)).toEqual([100, 110]);

    expect(series.top10Pct.map((t) => t.pct)).toEqual([25, 22]);
  });

  it('builds tracked from active-wallet events within windowH, excluding inactive wallets and out-of-window events', async () => {
    const series = await accumulationSeries(CA, 24);

    expect(series.tracked).not.toBeNull();
    expect(series.tracked!.buyClips).toBe(1);   // only the in-window active buy
    expect(series.tracked!.topWalletSells).toBe(1); // only the in-window active sell
  });

  it('returns tracked: null when there are no tracked-wallet events for the CA in window', async () => {
    const series = await accumulationSeries('ACCQ_SERIES_NO_TRACKED_CA', 24);
    expect(series.tracked).toBeNull();
    expect(series.points).toEqual([]);
  });
});

describe('latestAccumStatuses / recentAccumTransitions / latestAccumulationCheck (requires Postgres + migrations)', () => {
  const CA_MULTI = 'ACCQ_STATUS_MULTI';   // 3 checks -> latest + prev
  const CA_SINGLE = 'ACCQ_STATUS_SINGLE'; // 1 check -> prevStatus null
  const CA_STALE = 'ACCQ_STATUS_STALE';   // latest check is 2h old -> must NOT be returned
  const allCas = [CA_MULTI, CA_SINGLE, CA_STALE];

  const unmet: AccumCondition = { met: false, strong: false, detail: 'insufficient data' };
  function fakeResult(status: AccumulationResult['status']): AccumulationResult {
    return {
      status,
      conditions: { price: unmet, holders: unmet, buyers: unmet, netBuy: unmet, topWallets: unmet, liquidity: unmet },
      redFlags: [],
      metCount: 0,
    };
  }

  async function cleanup(): Promise<void> {
    const db = getDb();
    await db.delete(accumulationChecks).where(inArray(accumulationChecks.tokenCa, allCas));
    await db.delete(tokens).where(inArray(tokens.ca, allCas));
  }

  beforeAll(async () => {
    await cleanup();
    const db = getDb();
    await db.insert(tokens).values([
      { ca: CA_MULTI, name: 'Multi', symbol: 'M' },
      { ca: CA_SINGLE, name: 'Single', symbol: 'S' },
      { ca: CA_STALE, name: 'Stale', symbol: 'ST' },
    ]);
    // Insert in order: none -> watch -> accumulation (latest).
    await insertAccumulationCheck(CA_MULTI, fakeResult('none'), 24);
    await insertAccumulationCheck(CA_MULTI, fakeResult('watch'), 24);
    await insertAccumulationCheck(CA_MULTI, fakeResult('accumulation'), 24);
    await insertAccumulationCheck(CA_SINGLE, fakeResult('watch'), 24);
    // Same watch -> accumulation transition shape as CA_MULTI, but the latest (accumulation) row
    // is backdated 2h -- outside recentAccumTransitions' 30-minute freshness bound. Regression
    // case for the stale-check re-fire bug: a frozen (accumulation, prev=watch) pair must drop
    // out of the gather once its latest check goes stale, not be returned forever.
    await db.insert(accumulationChecks).values([
      { tokenCa: CA_STALE, status: 'watch', conditions: {}, redFlags: [], windowH: 24, ts: recentTs(3) },
      { tokenCa: CA_STALE, status: 'accumulation', conditions: {}, redFlags: [], windowH: 24, ts: recentTs(2) },
    ]);
  });

  afterAll(async () => {
    await cleanup();
    await closeDb();
  });

  it('latestAccumStatuses: returns latest + previous status per CA; single-check CA gets prevStatus null', async () => {
    const map = await latestAccumStatuses([CA_MULTI, CA_SINGLE, 'ACCQ_STATUS_UNKNOWN']);
    expect(map.get(CA_MULTI)).toEqual({ status: 'accumulation', prevStatus: 'watch' });
    expect(map.get(CA_SINGLE)).toEqual({ status: 'watch', prevStatus: null });
    expect(map.has('ACCQ_STATUS_UNKNOWN')).toBe(false);
  });

  it('latestAccumStatuses: empty input returns an empty Map without querying', async () => {
    const map = await latestAccumStatuses([]);
    expect(map.size).toBe(0);
  });

  it('recentAccumTransitions: includes both CAs with the same latest/prev shape, without a CA list', async () => {
    const rows = await recentAccumTransitions();
    const byCa = new Map(rows.map((r) => [r.tokenCa, r]));
    expect(byCa.get(CA_MULTI)).toEqual({ tokenCa: CA_MULTI, status: 'accumulation', prevStatus: 'watch' });
    expect(byCa.get(CA_SINGLE)).toEqual({ tokenCa: CA_SINGLE, status: 'watch', prevStatus: null });
  });

  it('recentAccumTransitions: excludes a transition pair whose latest check is stale (>30 minutes old)', async () => {
    const rows = await recentAccumTransitions();
    const byCa = new Map(rows.map((r) => [r.tokenCa, r]));
    expect(byCa.has(CA_STALE)).toBe(false);
  });

  it('latestAccumulationCheck: returns the full latest row', async () => {
    const row = await latestAccumulationCheck(CA_MULTI);
    expect(row).not.toBeNull();
    expect(row!.status).toBe('accumulation');
    expect(row!.windowH).toBe(24);
    expect(row!.redFlags).toEqual([]);
    expect(row!.conditions.price).toEqual(unmet);
  });

  it('latestAccumulationCheck: returns null for a CA with no checks', async () => {
    const row = await latestAccumulationCheck('ACCQ_STATUS_NEVER_CHECKED');
    expect(row).toBeNull();
  });
});
