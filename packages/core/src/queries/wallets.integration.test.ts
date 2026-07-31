import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import { wallets, walletEvents } from '../db/schema.js';
import { walletStats, walletTokenAggregates, recentBuyEvents, tokenTrackedWallets } from './wallets.js';
import {
  upsertWallet,
  insertWalletEvents,
  setWalletActive,
  deleteWallet,
  listWallets,
} from '../repo/wallets.js';

const WALLET_ACTIVE = 'WQ_WALLET_ACTIVE';
const WALLET_INACTIVE = 'WQ_WALLET_INACTIVE';
const WALLET_NO_SELLS = 'WQ_WALLET_NO_SELLS';
// Dedicated to the tokenTrackedWallets test below -- kept separate from WALLET_ACTIVE /
// WALLET_INACTIVE so its events don't bleed into the walletStats assertions above, which
// sum realizedSol/winRate across every token those two wallets have touched.
const WALLET_TRACKED_ACTIVE = 'WQ_WALLET_TRACKED_ACTIVE';
const WALLET_TRACKED_INACTIVE = 'WQ_WALLET_TRACKED_INACTIVE';

const CA_DECIDED = 'WQ_CA_DECIDED';   // has a sell -> "decided" for winRate
const CA_UNDECIDED = 'WQ_CA_UNDECIDED'; // buy only -> not decided
const CA_HOLDERS = 'WQ_CA_HOLDERS';
const CA_INFLOW = 'WQ_CA_INFLOW';
const CA_BUY_WINDOW = 'WQ_CA_BUY_WINDOW';
const CA_TRACKED_NET_BUY = 'WQ_CA_TRACKED_NET_BUY';

// Repo function test keys
const ITEST_W_UP = 'ITEST_W_UP';
const ITEST_W_DEDUPE = 'ITEST_W_DEDUPE';
const ITEST_W_ACTIVE = 'ITEST_W_ACTIVE';
const ITEST_W_DELETE = 'ITEST_W_DELETE';

const now = new Date();
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);

describe('wallet queries (requires local Postgres + migrations)', () => {
  beforeAll(async () => {
    const db = getDb();
    await db.insert(wallets).values([
      { address: WALLET_ACTIVE, label: 'active', source: 'manual', active: true },
      { address: WALLET_INACTIVE, label: 'inactive', source: 'manual', active: false },
      { address: WALLET_NO_SELLS, label: 'no-sells', source: 'manual', active: true },
      { address: WALLET_TRACKED_ACTIVE, label: 'tracked-active', source: 'manual', active: true },
      { address: WALLET_TRACKED_INACTIVE, label: 'tracked-inactive', source: 'manual', active: false },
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

      // tokenTrackedWallets: net-bought sign + active-only filter on CA_TRACKED_NET_BUY.
      // Uses dedicated wallets (not WALLET_ACTIVE/WALLET_INACTIVE) so this doesn't perturb
      // the walletStats sums above.
      // WALLET_TRACKED_ACTIVE buys 5, sells 2 -> netSol = +3 (net accumulated, positive).
      { wallet: WALLET_TRACKED_ACTIVE, tokenCa: CA_TRACKED_NET_BUY, ts: hoursAgo(2), side: 'buy', solAmount: 5, tokenAmount: 20, txSig: 'WQ_SIG_12' },
      { wallet: WALLET_TRACKED_ACTIVE, tokenCa: CA_TRACKED_NET_BUY, ts: hoursAgo(1), side: 'sell', solAmount: 2, tokenAmount: 8, txSig: 'WQ_SIG_13' },
      // WALLET_TRACKED_INACTIVE has history here too, but must be excluded entirely -- inactive
      // wallets drop out of the smart-money display and scoring inputs, not just net-position filtering.
      { wallet: WALLET_TRACKED_INACTIVE, tokenCa: CA_TRACKED_NET_BUY, ts: hoursAgo(1), side: 'buy', solAmount: 10, tokenAmount: 40, txSig: 'WQ_SIG_14' },
    ]);
  });

  afterAll(async () => {
    const db = getDb();
    const addrs = [
      WALLET_ACTIVE, WALLET_INACTIVE, WALLET_NO_SELLS,
      WALLET_TRACKED_ACTIVE, WALLET_TRACKED_INACTIVE,
      ITEST_W_UP, ITEST_W_DEDUPE, ITEST_W_ACTIVE, ITEST_W_DELETE,
    ];
    // Delete events first to satisfy FK constraint, then wallets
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

    // 3 decided tokens (CA_DECIDED +1 win, CA_HOLDERS 0.4-1=-0.6 loss, CA_INFLOW 5-2=+3 win)
    // -> 2 wins / 3 decided = 2/3.
    expect(winRate).toBeCloseTo(2 / 3);
    // Sum across ALL tokens: 1 + (-1) + (-0.6) + 3 + (-1 for CA_BUY_WINDOW buy) = 1.4.
    expect(realizedTotal).toBeCloseTo(1.4);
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

  it('tokenTrackedWallets: netSol is net-bought (positive = accumulating) and excludes inactive wallets', async () => {
    const rows = await tokenTrackedWallets(CA_TRACKED_NET_BUY);
    const active = rows.find((r) => r.wallet === WALLET_TRACKED_ACTIVE);
    expect(active).toBeDefined();
    // bought 5, sold 2 -> net-bought = +3, not the pre-fix "net-sold" -3.
    expect(active!.netSol).toBeCloseTo(3);
    expect(rows.some((r) => r.wallet === WALLET_TRACKED_INACTIVE)).toBe(false);
  });

  it('recentBuyEvents only includes buys from active wallets', async () => {
    const events = (await recentBuyEvents(6)).filter((e) => e.tokenCa === CA_BUY_WINDOW);
    expect(events).toHaveLength(1);
    expect(events[0]!.wallet).toBe(WALLET_ACTIVE);
  });

  it('upsertWallet: insert then update, partial field override', async () => {
    const db = getDb();

    // Insert initial wallet
    await upsertWallet({ address: ITEST_W_UP, label: 'A', source: 'manual' });
    let rows = await db.select().from(wallets).where(eq(wallets.address, ITEST_W_UP));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.label).toBe('A');
    expect(rows[0]!.source).toBe('manual');
    expect(rows[0]!.tags).toEqual([]);

    // Upsert again: update label and tags, source should remain unchanged
    await upsertWallet({ address: ITEST_W_UP, label: 'B', tags: ['x'] });
    rows = await db.select().from(wallets).where(eq(wallets.address, ITEST_W_UP));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.label).toBe('B');
    expect(rows[0]!.tags).toEqual(['x']);
    expect(rows[0]!.source).toBe('manual'); // unchanged because not in upsert call
  });

  it('insertWalletEvents: dedupe on txSig', async () => {
    const db = getDb();

    // Insert the wallet first
    await upsertWallet({ address: ITEST_W_DEDUPE, label: 'dedupe-test', source: 'test' });

    // Insert 2 events with unique txSigs
    const events1 = [
      {
        wallet: ITEST_W_DEDUPE,
        tokenCa: 'ITEST_CA_1',
        ts: new Date(),
        side: 'buy' as const,
        solAmount: 1,
        tokenAmount: 100,
        txSig: 'ITEST_SIG_1',
      },
      {
        wallet: ITEST_W_DEDUPE,
        tokenCa: 'ITEST_CA_2',
        ts: new Date(),
        side: 'sell' as const,
        solAmount: 2,
        tokenAmount: 50,
        txSig: 'ITEST_SIG_2',
      },
    ];
    const inserted1 = await insertWalletEvents(events1);
    expect(inserted1).toBe(2);

    // Re-insert the same 2 events: should return 0 (all deduplicated)
    const inserted2 = await insertWalletEvents(events1);
    expect(inserted2).toBe(0);

    // Verify total event count for this wallet is still 2
    const eventRows = await db.select().from(walletEvents).where(eq(walletEvents.wallet, ITEST_W_DEDUPE));
    expect(eventRows).toHaveLength(2);
  });

  it('setWalletActive: toggles wallet active status', async () => {
    const db = getDb();

    // Insert wallet with active=true (default)
    await upsertWallet({ address: ITEST_W_ACTIVE, label: 'active-test', source: 'test' });
    let rows = await db.select().from(wallets).where(eq(wallets.address, ITEST_W_ACTIVE));
    expect(rows[0]!.active).toBe(true);

    // Set active to false
    await setWalletActive(ITEST_W_ACTIVE, false);
    rows = await db.select().from(wallets).where(eq(wallets.address, ITEST_W_ACTIVE));
    expect(rows[0]!.active).toBe(false);

    // Verify listWallets also reflects the change
    const allWallets = await listWallets();
    const found = allWallets.find((w) => w.address === ITEST_W_ACTIVE);
    expect(found).toBeDefined();
    expect(found!.active).toBe(false);
  });

  it('deleteWallet: removes wallet and its events (FK-safe order)', async () => {
    const db = getDb();

    // Insert wallet
    await upsertWallet({ address: ITEST_W_DELETE, label: 'delete-test', source: 'test' });

    // Insert 2 events for this wallet
    const events = [
      {
        wallet: ITEST_W_DELETE,
        tokenCa: 'ITEST_CA_3',
        ts: new Date(),
        side: 'buy' as const,
        solAmount: 1,
        tokenAmount: 100,
        txSig: 'ITEST_SIG_3',
      },
      {
        wallet: ITEST_W_DELETE,
        tokenCa: 'ITEST_CA_4',
        ts: new Date(),
        side: 'sell' as const,
        solAmount: 2,
        tokenAmount: 50,
        txSig: 'ITEST_SIG_4',
      },
    ];
    await insertWalletEvents(events);

    // Verify events exist
    let eventRows = await db.select().from(walletEvents).where(eq(walletEvents.wallet, ITEST_W_DELETE));
    expect(eventRows).toHaveLength(2);

    // Delete the wallet (should also delete events)
    await deleteWallet(ITEST_W_DELETE);

    // Verify wallet is gone
    let walletRows = await db.select().from(wallets).where(eq(wallets.address, ITEST_W_DELETE));
    expect(walletRows).toHaveLength(0);

    // Verify events are gone
    eventRows = await db.select().from(walletEvents).where(eq(walletEvents.wallet, ITEST_W_DELETE));
    expect(eventRows).toHaveLength(0);
  });
});
