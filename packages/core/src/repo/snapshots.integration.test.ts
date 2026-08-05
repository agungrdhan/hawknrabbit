import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import { getDb, closeDb } from '../db/client.js';
import {
  tokens, tokenSnapshots, safetyChecks, wallets, walletEvents, alerts,
  holderSamples, accumulationChecks,
} from '../db/schema.js';
import { eq, inArray, and } from 'drizzle-orm';
import { upsertToken, insertSnapshot, insertSafety, pruneOldRows } from './snapshots.js';
import { insertHolderSample, insertAccumulationCheck, latestHolderSampleAges } from './accumulation.js';
import { evaluateGates, DEFAULT_GATE_CONFIG } from '../scoring/gates.js';
import type { AccumulationResult, AccumCondition } from '../scoring/accumulation.js';
import { postDumpSeries } from '../queries/postdump.js';

const ca = 'INTEG_CA_1';
const ca2 = 'INTEG_CA_2';
const caImageUrl = 'INTEG_CA_IMAGEURL';
const now = new Date('2026-07-30T00:00:00Z');
const walletAddr = 'INTEG_WALLET_1';

const CA_PRUNE_ALERTS = 'INTEG_CA_PRUNE_ALERTS';
const CA_ACCUM_1 = 'INTEG_CA_ACCUM_1';
const CA_ACCUM_2 = 'INTEG_CA_ACCUM_2';
const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000);

describe('snapshots repo (requires local Postgres + migrations)', () => {
  afterAll(async () => {
    const db = getDb();
    await db.delete(safetyChecks).where(eq(safetyChecks.tokenCa, ca));
    await db.delete(tokenSnapshots).where(eq(tokenSnapshots.tokenCa, ca));
    await db.delete(tokens).where(eq(tokens.ca, ca));
    await db.delete(tokens).where(eq(tokens.ca, ca2));
    await db.delete(tokens).where(eq(tokens.ca, caImageUrl));
    await db.delete(walletEvents).where(eq(walletEvents.wallet, walletAddr));
    await db.delete(wallets).where(eq(wallets.address, walletAddr));
    await db.delete(alerts).where(inArray(alerts.dedupKey, [
      'PRUNE_ACKED_OLD', 'PRUNE_ACKED_RECENT', 'PRUNE_UNACKED_OLD', 'PRUNE_UNACKED_MID', 'PRUNE_UNACKED_RECENT',
    ]));
    await db.delete(holderSamples).where(inArray(holderSamples.tokenCa, [CA_ACCUM_1, CA_ACCUM_2]));
    await db.delete(accumulationChecks).where(inArray(accumulationChecks.tokenCa, [CA_ACCUM_1, CA_ACCUM_2]));
    await closeDb();
  });

  it('upserts a token idempotently', async () => {
    await upsertToken({ ca, name: 'A', symbol: 'A', pairCreatedAt: null });
    await upsertToken({ ca, name: 'B', symbol: 'B', pairCreatedAt: null });
    const rows = await getDb().select().from(tokens).where(eq(tokens.ca, ca));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.symbol).toBe('B');
  });

  it('preserves first-touch discovery_source on conflicting upserts', async () => {
    await upsertToken({ ca: ca2, name: 'A', symbol: 'A', pairCreatedAt: null }, 'profile');
    await upsertToken({ ca: ca2, name: 'B', symbol: 'B', pairCreatedAt: null }, 'boost');
    const rows = await getDb().select().from(tokens).where(eq(tokens.ca, ca2));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.discoverySource).toBe('profile');
    expect(rows[0]?.symbol).toBe('B');
  });

  it('preserves a captured imageUrl when a later upsert carries null, and updates on non-null', async () => {
    const caImageUrl = 'INTEG_CA_IMAGEURL';

    // First upsert: set imageUrl
    await upsertToken({ ca: caImageUrl, name: 'Token', symbol: 'TKN', pairCreatedAt: null, imageUrl: 'https://img.example/a.png' });
    let rows = await getDb().select().from(tokens).where(eq(tokens.ca, caImageUrl));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.imageUrl).toBe('https://img.example/a.png');

    // Second upsert: null imageUrl, changed symbol → imageUrl preserved
    await upsertToken({ ca: caImageUrl, name: 'Token', symbol: 'TKN2', pairCreatedAt: null, imageUrl: null });
    rows = await getDb().select().from(tokens).where(eq(tokens.ca, caImageUrl));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.imageUrl).toBe('https://img.example/a.png');
    expect(rows[0]?.symbol).toBe('TKN2');

    // Third upsert: new imageUrl → imageUrl updated
    await upsertToken({ ca: caImageUrl, name: 'Token', symbol: 'TKN3', pairCreatedAt: null, imageUrl: 'https://img.example/b.png' });
    rows = await getDb().select().from(tokens).where(eq(tokens.ca, caImageUrl));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.imageUrl).toBe('https://img.example/b.png');
  });

  it('inserts a snapshot row', async () => {
    await insertSnapshot(
      { ca, priceUsd: 1, mcap: 2, liquidityUsd: 3, volume24h: 4, fetchedAt: now },
      'dexscreener',
    );
    const rows = await getDb().select().from(tokenSnapshots).where(eq(tokenSnapshots.tokenCa, ca));
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });

  it('inserts a safety row derived from the gate engine', async () => {
    const gate = evaluateGates(
      { ca, mintAuthorityRevoked: false, freezeAuthorityRevoked: true,
        top10HolderPct: 10, lpBurnedOrLocked: true, honeypot: false, fetchedAt: now },
      DEFAULT_GATE_CONFIG,
    );
    await insertSafety(ca, gate, now);
    const rows = await getDb().select().from(safetyChecks).where(eq(safetyChecks.tokenCa, ca));
    expect(rows[0]?.passed).toBe(false);
    expect(rows[0]?.mintRevoked).toBe('fail');
  });

  it('inserts a wallet and a wallet event, with tx_sig conflicts idempotent', async () => {
    const db = getDb();
    await db.insert(wallets).values({ address: walletAddr, label: 'test', source: 'manual' });

    const event = {
      wallet: walletAddr,
      tokenCa: ca,
      ts: now,
      side: 'buy' as const,
      solAmount: 1.5,
      tokenAmount: 1000,
      txSig: 'INTEG_TX_SIG_1',
    };

    await db.insert(walletEvents).values(event).onConflictDoNothing({ target: walletEvents.txSig });
    await db.insert(walletEvents).values(event).onConflictDoNothing({ target: walletEvents.txSig });

    const rows = await getDb()
      .select()
      .from(walletEvents)
      .where(eq(walletEvents.txSig, 'INTEG_TX_SIG_1'));
    expect(rows).toHaveLength(1);
  });

  it('pruneOldRows: deletes acked alerts past 30d and unacked alerts past 90d, keeps everything else', async () => {
    const db = getDb();
    await db.insert(alerts).values([
      // acked, past the 30d acked threshold -> deleted
      { type: 'momentum', tokenCa: CA_PRUNE_ALERTS, ts: daysAgo(40), payload: {}, acknowledged: true, dedupKey: 'PRUNE_ACKED_OLD' },
      // acked, within 30d -> kept
      { type: 'momentum', tokenCa: CA_PRUNE_ALERTS, ts: daysAgo(10), payload: {}, acknowledged: true, dedupKey: 'PRUNE_ACKED_RECENT' },
      // unacked, past the 90d unacked threshold -> deleted (the new behavior)
      { type: 'safety_break', tokenCa: CA_PRUNE_ALERTS, ts: daysAgo(100), payload: {}, acknowledged: false, dedupKey: 'PRUNE_UNACKED_OLD' },
      // unacked, past 30d but within 90d -> kept (would've been wrongly excluded pre-fix too, but confirms the boundary)
      { type: 'safety_break', tokenCa: CA_PRUNE_ALERTS, ts: daysAgo(60), payload: {}, acknowledged: false, dedupKey: 'PRUNE_UNACKED_MID' },
      // unacked, recent -> kept
      { type: 'convergence', tokenCa: CA_PRUNE_ALERTS, ts: daysAgo(1), payload: {}, acknowledged: false, dedupKey: 'PRUNE_UNACKED_RECENT' },
    ]);

    await pruneOldRows();

    const remaining = await db
      .select({ dedupKey: alerts.dedupKey })
      .from(alerts)
      .where(eq(alerts.tokenCa, CA_PRUNE_ALERTS));
    const keys = remaining.map((r) => r.dedupKey).sort();

    expect(keys).toEqual(['PRUNE_ACKED_RECENT', 'PRUNE_UNACKED_MID', 'PRUNE_UNACKED_RECENT'].sort());
  });

  it('inserts a snapshot with buys24h/sells24h', async () => {
    await insertSnapshot(
      { ca, priceUsd: 1, mcap: 2, liquidityUsd: 3, volume24h: 4, fetchedAt: now, buys24h: 120, sells24h: 80 },
      'dexscreener',
    );
    const rows = await getDb()
      .select()
      .from(tokenSnapshots)
      .where(eq(tokenSnapshots.tokenCa, ca));
    const row = rows.find((r) => r.buys24h === 120);
    expect(row?.buys24h).toBe(120);
    expect(row?.sells24h).toBe(80);
  });

  it('insertHolderSample: appends without dedup; latestHolderSampleAges maps latest ts per CA', async () => {
    await insertHolderSample(CA_ACCUM_1, 100);
    await insertHolderSample(CA_ACCUM_1, 105);
    await insertHolderSample(CA_ACCUM_2, 50);

    const rows = await getDb().select().from(holderSamples).where(eq(holderSamples.tokenCa, CA_ACCUM_1));
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.holders).sort()).toEqual([100, 105]);

    const ages = await latestHolderSampleAges([CA_ACCUM_1, CA_ACCUM_2, 'INTEG_CA_UNSAMPLED']);
    expect(ages.has(CA_ACCUM_1)).toBe(true);
    expect(ages.has(CA_ACCUM_2)).toBe(true);
    expect(ages.has('INTEG_CA_UNSAMPLED')).toBe(false);
  });

  it('latestHolderSampleAges: empty input returns an empty Map without querying', async () => {
    const ages = await latestHolderSampleAges([]);
    expect(ages.size).toBe(0);
  });

  it('insertAccumulationCheck: round-trips status/conditions/redFlags', async () => {
    const unmet: AccumCondition = { met: false, strong: false, detail: 'insufficient data' };
    const result: AccumulationResult = {
      status: 'watch',
      conditions: {
        price: { met: true, strong: false, detail: 'ok' },
        holders: unmet,
        buyers: unmet,
        netBuy: unmet,
        topWallets: unmet,
        liquidity: unmet,
      },
      redFlags: ['thin_liquidity'],
      metCount: 1,
    };
    await insertAccumulationCheck(CA_ACCUM_1, result, 24);

    const rows = await getDb()
      .select()
      .from(accumulationChecks)
      .where(eq(accumulationChecks.tokenCa, CA_ACCUM_1));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe('watch');
    expect(rows[0]?.conditions).toEqual(result.conditions);
    expect(rows[0]?.redFlags).toEqual(['thin_liquidity']);
    expect(rows[0]?.windowH).toBe(24);
  });

  // I3: requires migration 0011 (tokens.ath_mcap_observed) applied to the target DB.
  describe('ath_mcap_observed high-water mark (requires migration 0011)', () => {
    const CA_ATH = 'INTEG_CA_ATH_HIGHWATER';

    beforeAll(async () => {
      const db = getDb();
      // token_snapshots.token_ca has an FK to tokens.ca -- the token row must exist
      // before insertSnapshot can write a snapshot for it (same pattern as every other
      // suite in this file: upsertToken/insert-tokens-first, delete-snapshots-then-token
      // last, FK-safe order both ways).
      await db.delete(tokenSnapshots).where(eq(tokenSnapshots.tokenCa, CA_ATH));
      await db.delete(tokens).where(eq(tokens.ca, CA_ATH));
      await db.insert(tokens).values({ ca: CA_ATH });
    });

    afterAll(async () => {
      const db = getDb();
      await db.delete(tokenSnapshots).where(eq(tokenSnapshots.tokenCa, CA_ATH));
      await db.delete(tokens).where(eq(tokens.ca, CA_ATH));
    });

    it('insertSnapshot(mcap=2M) then insertSnapshot(mcap=1M): high-water stays 2M and survives the 2M row being deleted (pruning simulation)', async () => {
      await insertSnapshot({ ca: CA_ATH, priceUsd: 1, mcap: 2_000_000, liquidityUsd: 1, volume24h: 1, fetchedAt: new Date(Date.now() - 2 * 3600_000) }, 'dexscreener');
      await insertSnapshot({ ca: CA_ATH, priceUsd: 1, mcap: 1_000_000, liquidityUsd: 1, volume24h: 1, fetchedAt: new Date(Date.now() - 3600_000) }, 'dexscreener');

      const [row] = await getDb().select().from(tokens).where(eq(tokens.ca, CA_ATH));
      expect((row as unknown as { athMcapObserved: number | null })?.athMcapObserved).toBe(2_000_000);

      // Simulate the 14d retention sweep pruning the peak snapshot row: the raw
      // max(token_snapshots.mcap) scan would now decay to 1M, but the high-water
      // column must keep remembering 2M.
      await getDb().delete(tokenSnapshots).where(
        and(eq(tokenSnapshots.tokenCa, CA_ATH), eq(tokenSnapshots.mcap, 2_000_000)),
      );

      const series = await postDumpSeries(CA_ATH, 48);
      expect(series.observedAthMcap).toBe(2_000_000);
    });
  });
});
