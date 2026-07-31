import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import { wallets, walletEvents } from '../db/schema.js';
import { walletStats, walletTokenAggregates, recentBuyEvents } from './wallets.js';

const WALLET_ACTIVE = 'WQ_WALLET_ACTIVE';
const WALLET_INACTIVE = 'WQ_WALLET_INACTIVE';
const WALLET_NO_SELLS = 'WQ_WALLET_NO_SELLS';

const CA_DECIDED = 'WQ_CA_DECIDED';   // has a sell -> "decided" for winRate
const CA_UNDECIDED = 'WQ_CA_UNDECIDED'; // buy only -> not decided
const CA_HOLDERS = 'WQ_CA_HOLDERS';
const CA_INFLOW = 'WQ_CA_INFLOW';
const CA_BUY_WINDOW = 'WQ_CA_BUY_WINDOW';

const now = new Date();
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);

describe('wallet queries (requires local Postgres + migrations)', () => {
  beforeAll(async () => {
    const db = getDb();
    await db.insert(wallets).values([
      { address: WALLET_ACTIVE, label: 'active', source: 'manual', active: true },
      { address: WALLET_INACTIVE, label: 'inactive', source: 'manual', active: false },
      { address: WALLET_NO_SELLS, label: 'no-sells', source: 'manual', active: true },
    ]);

    await db.insert(walletEvents).values([
      // walletStats: CA_DECIDED -> buy 2 SOL, sell 3 SOL => realizedSol = +1, a "win"
      { wallet: WALLET_ACTIVE, tokenCa: CA_DECIDED, ts: hoursAgo(2), side: 'buy', solAmount: 2, tokenAmount: 100, txSig: 'WQ_SIG_1' },
      { wallet: WALLET_ACTIVE, tokenCa: CA_DECIDED, ts: hoursAgo(1), side: 'sell', solAmount: 3, tokenAmount: 100, txSig: 'WQ_SIG_2' },
      // walletStats: CA_UNDECIDED -> buy only, no sell => excluded from winRate denominator
      { wallet: WALLET_ACTIVE, tokenCa: CA_UNDECIDED, ts: hoursAgo(3), side: 'buy', solAmount: 1, tokenAmount: 50, txSig: 'WQ_SIG_3' },

      // walletStats: WALLET_NO_SELLS has bought into tokens but never sold anything -> winRate is null.
      { wallet: WALLET_NO_SELLS, tokenCa: CA_UNDECIDED, ts: hoursAgo(3), side: 'buy', solAmount: 1, tokenAmount: 50, txSig: 'WQ_SIG_3B' },

      // walletTokenAggregates: trackedHolders on CA_HOLDERS.
      // WALLET_ACTIVE ends net-long (100 - 40 = 60 > 0) -> counted.
      { wallet: WALLET_ACTIVE, tokenCa: CA_HOLDERS, ts: hoursAgo(5), side: 'buy', solAmount: 1, tokenAmount: 100, txSig: 'WQ_SIG_4' },
      { wallet: WALLET_ACTIVE, tokenCa: CA_HOLDERS, ts: hoursAgo(4), side: 'sell', solAmount: 0.4, tokenAmount: 40, txSig: 'WQ_SIG_5' },
      // WALLET_INACTIVE ends net-flat/short (50 - 60 = -10 <= 0) -> NOT counted.
      { wallet: WALLET_INACTIVE, tokenCa: CA_HOLDERS, ts: hoursAgo(5), side: 'buy', solAmount: 1, tokenAmount: 50, txSig: 'WQ_SIG_6' },
      { wallet: WALLET_INACTIVE, tokenCa: CA_HOLDERS, ts: hoursAgo(4), side: 'sell', solAmount: 1.2, tokenAmount: 60, txSig: 'WQ_SIG_7' },

      // walletTokenAggregates: netInflowSol24h window edge on CA_INFLOW.
      // Inside the 24h window: +2 SOL buy.
      { wallet: WALLET_ACTIVE, tokenCa: CA_INFLOW, ts: hoursAgo(23), side: 'buy', solAmount: 2, tokenAmount: 10, txSig: 'WQ_SIG_8' },
      // Outside the 24h window (must NOT be counted): a 5 SOL sell that would otherwise flip the sign.
      { wallet: WALLET_ACTIVE, tokenCa: CA_INFLOW, ts: hoursAgo(25), side: 'sell', solAmount: 5, tokenAmount: 10, txSig: 'WQ_SIG_9' },

      // recentBuyEvents: active-only filter on CA_BUY_WINDOW, both within window.
      { wallet: WALLET_ACTIVE, tokenCa: CA_BUY_WINDOW, ts: hoursAgo(1), side: 'buy', solAmount: 1, tokenAmount: 10, txSig: 'WQ_SIG_10' },
      { wallet: WALLET_INACTIVE, tokenCa: CA_BUY_WINDOW, ts: hoursAgo(1), side: 'buy', solAmount: 1, tokenAmount: 10, txSig: 'WQ_SIG_11' },
    ]);
  });

  afterAll(async () => {
    const db = getDb();
    const addrs = [WALLET_ACTIVE, WALLET_INACTIVE, WALLET_NO_SELLS];
    await db.delete(walletEvents).where(inArray(walletEvents.wallet, addrs));
    await db.delete(wallets).where(inArray(wallets.address, addrs));
    await closeDb();
  });

  it('walletStats computes realized P&L per token, winRate over decided tokens only, and the total', async () => {
    const { stats, winRate, realizedTotal } = await walletStats(WALLET_ACTIVE);

    const decided = stats.find((s) => s.tokenCa === CA_DECIDED);
    expect(decided).toMatchObject({ buys: 1, sells: 1, realizedSol: 1 });

    const undecided = stats.find((s) => s.tokenCa === CA_UNDECIDED);
    expect(undecided).toMatchObject({ buys: 1, sells: 0, realizedSol: -1 });

    // 1 decided token (CA_DECIDED), realized > 0 -> 1 win / 1 decided = 1.0
    expect(winRate).toBe(1);
    // Sum across ALL tokens (decided + undecided): 1 + (-1) = 0.
    expect(realizedTotal).toBeCloseTo(0);
  });

  it('winRate is null when the wallet has no decided tokens (no sells anywhere)', async () => {
    const { winRate, realizedTotal } = await walletStats(WALLET_NO_SELLS);
    expect(winRate).toBeNull();
    expect(realizedTotal).toBeCloseTo(-1); // one buy, never sold -> still counted in the total
  });

  it('walletTokenAggregates: trackedHolders counts only wallets net-long the CA', async () => {
    const agg = await walletTokenAggregates([CA_HOLDERS]);
    expect(agg.get(CA_HOLDERS)?.trackedHolders).toBe(1);
  });

  it('walletTokenAggregates: netInflowSol24h respects the 24h window edge', async () => {
    const agg = await walletTokenAggregates([CA_INFLOW]);
    // Only the +2 SOL buy at -23h counts; the -5 SOL sell at -25h is outside the window.
    expect(agg.get(CA_INFLOW)?.netInflowSol24h).toBeCloseTo(2);
  });

  it('walletTokenAggregates: empty input returns an empty map with no query', async () => {
    const agg = await walletTokenAggregates([]);
    expect(agg.size).toBe(0);
  });

  it('recentBuyEvents only includes buys from active wallets', async () => {
    const events = (await recentBuyEvents(6)).filter((e) => e.tokenCa === CA_BUY_WINDOW);
    expect(events).toHaveLength(1);
    expect(events[0]!.wallet).toBe(WALLET_ACTIVE);
  });
});
