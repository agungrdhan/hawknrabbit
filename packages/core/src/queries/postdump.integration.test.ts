import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { inArray } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import { tokens, tokenSnapshots, postDumpChecks } from '../db/schema.js';
import { postDumpSeries, postDumpTargets } from './postdump.js';
import { insertPostDumpCheck, latestPostDumpCheck } from '../repo/postDumpChecks.js';
import type { PostDumpResult } from '../scoring/postdump.js';

const CA = 'ITEST_POSTDUMP_1';
const h = 3600_000;
const recentTs = (hoursAgo: number) => new Date(Date.now() - hoursAgo * h);

// Matches DEFAULT_POSTDUMP_CONFIG: minLiquidityUsd 20_000, minAthMcap 750_000.
const MIN_LIQ = 20_000;
const MIN_ATH_MCAP = 750_000;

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

describe('postDumpTargets (requires Postgres + migrations)', () => {
  const CA_IN_PREFILTER = 'PDQ_IN_PREFILTER';       // fresh snapshot, liq 30k, historical mcap 500k -> INCLUDED
  const CA_LOW_LIQ = 'PDQ_LOW_LIQ';                 // fresh snapshot, liq below minLiquidityUsd -> EXCLUDED
  const CA_LOW_MAX_MCAP = 'PDQ_LOW_MAX_MCAP';       // fresh snapshot, max mcap ever only 200k -> EXCLUDED
  const CA_STALE = 'PDQ_STALE';                     // no snapshot within 48h -> EXCLUDED
  const CA_ROTATION_UNCHECKED = 'PDQ_ROTATION_UNCHECKED'; // never checked -> sorts first
  const CA_ROTATION_CHECKED = 'PDQ_ROTATION_CHECKED';     // has an old post_dump_checks row -> sorts after
  // I1: only the backfilled high-water column clears the ATH gate; every snapshot mcap is
  // small. Must still be INCLUDED -- the gate has to mirror postDumpSeries' GREATEST.
  const CA_HIGH_WATER_ONLY = 'PDQ_HIGH_WATER_ONLY';

  const allCas = [
    CA_IN_PREFILTER, CA_LOW_LIQ, CA_LOW_MAX_MCAP, CA_STALE,
    CA_ROTATION_UNCHECKED, CA_ROTATION_CHECKED, CA_HIGH_WATER_ONLY,
  ];

  async function cleanup(): Promise<void> {
    const db = getDb();
    await db.delete(postDumpChecks).where(inArray(postDumpChecks.tokenCa, allCas));
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, allCas));
    await db.delete(tokens).where(inArray(tokens.ca, allCas));
  }

  beforeAll(async () => {
    await cleanup();
    const db = getDb();
    await db.insert(tokens).values([
      ...allCas.filter((ca) => ca !== CA_HIGH_WATER_ONLY).map((ca) => ({ ca })),
      // High-water column carries the only big ATH (900k); every snapshot mcap stays low.
      { ca: CA_HIGH_WATER_ONLY, athMcapObserved: 900_000 },
    ]);
    await db.insert(tokenSnapshots).values([
      // Two rows: an old high-mcap row (ATH prefilter) plus a fresh low-liq/low-mcap row
      // so the "latest snapshot" liquidity check and the "max ever" mcap check are
      // clearly independent of each other.
      { tokenCa: CA_IN_PREFILTER, ts: recentTs(40), mcap: 500_000, source: 'dexscreener' },
      { tokenCa: CA_IN_PREFILTER, ts: recentTs(1), liquidityUsd: 30_000, source: 'dexscreener' },

      { tokenCa: CA_LOW_LIQ, ts: recentTs(40), mcap: 500_000, source: 'dexscreener' },
      { tokenCa: CA_LOW_LIQ, ts: recentTs(1), liquidityUsd: 5_000, source: 'dexscreener' },

      { tokenCa: CA_LOW_MAX_MCAP, ts: recentTs(40), mcap: 200_000, source: 'dexscreener' },
      { tokenCa: CA_LOW_MAX_MCAP, ts: recentTs(1), liquidityUsd: 30_000, source: 'dexscreener' },

      { tokenCa: CA_STALE, ts: recentTs(72), mcap: 500_000, liquidityUsd: 30_000, source: 'dexscreener' },

      { tokenCa: CA_ROTATION_UNCHECKED, ts: recentTs(40), mcap: 500_000, source: 'dexscreener' },
      { tokenCa: CA_ROTATION_UNCHECKED, ts: recentTs(1), liquidityUsd: 30_000, source: 'dexscreener' },

      { tokenCa: CA_ROTATION_CHECKED, ts: recentTs(40), mcap: 500_000, source: 'dexscreener' },
      { tokenCa: CA_ROTATION_CHECKED, ts: recentTs(1), liquidityUsd: 30_000, source: 'dexscreener' },

      { tokenCa: CA_HIGH_WATER_ONLY, ts: recentTs(40), mcap: 50_000, source: 'dexscreener' },
      { tokenCa: CA_HIGH_WATER_ONLY, ts: recentTs(1), mcap: 60_000, liquidityUsd: 30_000, source: 'dexscreener' },
    ]);
    // CA_ROTATION_CHECKED has an existing (old) post_dump_checks row -> must rank after the
    // never-checked CA_ROTATION_UNCHECKED.
    await db.insert(postDumpChecks).values({
      tokenCa: CA_ROTATION_CHECKED, ts: recentTs(200), status: 'unchecked', criteria: {}, athRef: null, windowH: 48,
    });
  });

  afterAll(async () => {
    await cleanup();
  });

  it('includes an in-prefilter token: fresh snapshot, liq > minLiquidityUsd, historical max mcap > minAthMcap*0.5', async () => {
    const targets = await postDumpTargets(500, MIN_LIQ, MIN_ATH_MCAP);
    expect(targets).toContain(CA_IN_PREFILTER);
  });

  it('I1: includes a token whose ONLY big ATH lives in ath_mcap_observed (all snapshots small)', async () => {
    const targets = await postDumpTargets(500, MIN_LIQ, MIN_ATH_MCAP);
    expect(targets).toContain(CA_HIGH_WATER_ONLY);
  });

  it('excludes low-liquidity, low-max-mcap, and stale-snapshot tokens', async () => {
    const targets = await postDumpTargets(500, MIN_LIQ, MIN_ATH_MCAP);
    expect(targets).not.toContain(CA_LOW_LIQ);
    expect(targets).not.toContain(CA_LOW_MAX_MCAP);
    expect(targets).not.toContain(CA_STALE);
  });

  it('rotation: a CA with an old post_dump_checks row sorts after a never-checked one', async () => {
    const targets = await postDumpTargets(500, MIN_LIQ, MIN_ATH_MCAP);
    const idxUnchecked = targets.indexOf(CA_ROTATION_UNCHECKED);
    const idxChecked = targets.indexOf(CA_ROTATION_CHECKED);
    expect(idxUnchecked).toBeGreaterThanOrEqual(0);
    expect(idxChecked).toBeGreaterThanOrEqual(0);
    expect(idxUnchecked).toBeLessThan(idxChecked);
  });

  it('clamps and respects the cap', async () => {
    const targets = await postDumpTargets(1, MIN_LIQ, MIN_ATH_MCAP);
    expect(targets.length).toBeLessThanOrEqual(1);
  });
});

describe('postDumpChecks repo round-trip (requires Postgres + migrations)', () => {
  const CA_REPO = 'PDQ_REPO_ROUNDTRIP';

  async function cleanup(): Promise<void> {
    const db = getDb();
    await db.delete(postDumpChecks).where(inArray(postDumpChecks.tokenCa, [CA_REPO]));
    await db.delete(tokens).where(inArray(tokens.ca, [CA_REPO]));
  }

  beforeAll(async () => {
    await cleanup();
    await getDb().insert(tokens).values({ ca: CA_REPO });
  });

  afterAll(async () => {
    await cleanup();
    await closeDb();
  });

  function fakeResult(verdict: PostDumpResult['verdict']): PostDumpResult {
    return {
      verdict,
      criteria: {
        ath: { status: 'met', detail: 'ath ok' },
        drawdown: { status: 'met', detail: 'drawdown ok' },
        top10: { status: 'met', detail: 'top10 ok' },
        dev: { status: 'met', detail: 'dev ok' },
        insiders: { status: 'met', detail: 'insiders ok' },
        snipers: { status: 'met', detail: 'snipers ok' },
        holders: { status: 'met', detail: 'holders ok' },
        rug: { status: 'met', detail: 'rug ok' },
        phishing: { status: 'met', detail: 'phishing ok' },
        bundler: { status: 'met', detail: 'bundler ok' },
        fees: { status: 'met', detail: 'fees ok' },
        liquidity: { status: 'met', detail: 'liquidity ok' },
        volume2d: { status: 'met', detail: 'volume2d ok' },
        higherLow: { status: 'met', detail: 'higherLow ok' },
        maStructure: { status: 'met', detail: 'maStructure ok' },
      },
      athRef: { source: 'gmgn', mcap: 1_000_000 },
    };
  }

  it('insertPostDumpCheck then latestPostDumpCheck returns the inserted status/athRef/windowH', async () => {
    await insertPostDumpCheck(CA_REPO, fakeResult('pass'), 48);
    const row = await latestPostDumpCheck(CA_REPO);
    expect(row).not.toBeNull();
    expect(row!.status).toBe('pass');
    expect(row!.athRef).toEqual({ source: 'gmgn', mcap: 1_000_000 });
    expect(row!.windowH).toBe(48);
  });

  it('a second insert becomes the latest', async () => {
    await insertPostDumpCheck(CA_REPO, fakeResult('fail'), 48);
    const row = await latestPostDumpCheck(CA_REPO);
    expect(row!.status).toBe('fail');
  });
});
