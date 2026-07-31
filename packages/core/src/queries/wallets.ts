import { sql, eq, desc } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { walletEvents } from '../db/schema.js';
import { listWallets } from '../repo/wallets.js';
import { parseWalletSwaps, type WalletSwap, type HeliusAdapter } from '../adapters/helius.js';

export type WalletEventRow = typeof walletEvents.$inferSelect;

export interface WalletTokenStat {
  tokenCa: string;
  realizedSol: number;
  buys: number;
  sells: number;
}

/**
 * Per-token realized P&L for a wallet, plus win rate over "decided" tokens
 * (tokens with at least one sell). winRate is null when there are no decided
 * tokens yet (nothing sold), never 0 -- 0 wins over 0 decided is undefined, not a loss.
 *
 * Sourced entirely from wallet_events, which the hourly prune sweep retains
 * for 30 days (see `pruneOldRows`). These figures are a 30-day realized
 * window, not lifetime P&L -- older buys/sells have already rolled off.
 */
export async function walletStats(
  address: string,
): Promise<{ stats: WalletTokenStat[]; winRate: number | null; realizedTotal: number }> {
  const rows = await getDb().execute(sql`
    SELECT
      token_ca AS "tokenCa",
      SUM(CASE WHEN side = 'buy' THEN 1 ELSE 0 END)::int AS buys,
      SUM(CASE WHEN side = 'sell' THEN 1 ELSE 0 END)::int AS sells,
      COALESCE(SUM(CASE WHEN side = 'sell' THEN sol_amount ELSE -sol_amount END), 0) AS "realizedSol"
    FROM wallet_events
    WHERE wallet = ${address}
    GROUP BY token_ca
  `);

  const stats: WalletTokenStat[] = (rows as unknown as any[]).map((r) => ({
    tokenCa: r.tokenCa as string,
    realizedSol: Number(r.realizedSol),
    buys: Number(r.buys),
    sells: Number(r.sells),
  }));

  const decided = stats.filter((s) => s.sells >= 1);
  const wins = decided.filter((s) => s.realizedSol > 0);
  const winRate = decided.length > 0 ? wins.length / decided.length : null;
  const realizedTotal = stats.reduce((sum, s) => sum + s.realizedSol, 0);

  return { stats, winRate, realizedTotal };
}

export async function recentWalletEvents(address: string, limit = 50): Promise<WalletEventRow[]> {
  const n = Math.max(1, Math.min(500, Math.floor(limit)));
  return getDb()
    .select()
    .from(walletEvents)
    .where(eq(walletEvents.wallet, address))
    .orderBy(desc(walletEvents.ts))
    .limit(n);
}

export interface TokenWalletAgg {
  tokenCa: string;
  trackedHolders: number;
  netInflowSol24h: number;
}

/**
 * Per-CA tracked-money signal: trackedHolders = wallets currently net-long the
 * token (all-time buys - sells > 0); netInflowSol24h = tracked buy-sol minus
 * sell-sol in the last 24h (positive = money flowing in). Restricted to
 * currently-active wallets (consistent with `recentBuyEvents` and
 * `tokenTrackedWallets`) -- deactivating a wallet removes it from this
 * scoring input immediately, not just from the smart-money display.
 *
 * "All-time" here means everything still inside the wallet_events 30-day
 * retention window (see `pruneOldRows`), not the wallet's actual lifetime.
 */
export async function walletTokenAggregates(cas: string[]): Promise<Map<string, TokenWalletAgg>> {
  const out = new Map<string, TokenWalletAgg>();
  if (cas.length === 0) return out;

  const inList = sql.join(cas.map((c) => sql`${c}`), sql`, `);

  const rows = await getDb().execute(sql`
    WITH wallet_net AS (
      SELECT we.token_ca, we.wallet,
        SUM(CASE WHEN we.side = 'buy' THEN we.token_amount ELSE -we.token_amount END) AS net_amount
      FROM wallet_events we
      JOIN wallets w ON w.address = we.wallet
      WHERE we.token_ca IN (${inList}) AND w.active = true
      GROUP BY we.token_ca, we.wallet
    ),
    holders AS (
      SELECT token_ca, COUNT(*) AS holders
      FROM wallet_net
      WHERE net_amount > 0
      GROUP BY token_ca
    ),
    inflow AS (
      SELECT we.token_ca,
        SUM(CASE WHEN we.side = 'buy' THEN we.sol_amount ELSE -we.sol_amount END) AS inflow
      FROM wallet_events we
      JOIN wallets w ON w.address = we.wallet
      WHERE we.token_ca IN (${inList}) AND w.active = true AND we.ts >= now() - interval '24 hours'
      GROUP BY we.token_ca
    )
    SELECT
      COALESCE(h.token_ca, i.token_ca) AS "tokenCa",
      COALESCE(h.holders, 0)::int AS "trackedHolders",
      COALESCE(i.inflow, 0) AS "netInflowSol24h"
    FROM holders h
    FULL OUTER JOIN inflow i ON h.token_ca = i.token_ca
  `);

  for (const r of rows as unknown as any[]) {
    out.set(r.tokenCa as string, {
      tokenCa: r.tokenCa as string,
      trackedHolders: Number(r.trackedHolders),
      netInflowSol24h: Number(r.netInflowSol24h),
    });
  }
  return out;
}

/**
 * Active tracked wallets with any history on a CA, most-recently-active
 * first. netSol is net SOL deployed into the token; positive = accumulated
 * (bought more than sold), negative = distributed (sold more than bought).
 * Restricted to currently-active wallets (consistent with `recentBuyEvents`
 * and `walletTokenAggregates`) -- deactivating a wallet drops it from the
 * smart-money display immediately.
 *
 * "Any history" means whatever's still inside the wallet_events 30-day
 * retention window (see `pruneOldRows`) -- not the wallet's full lifetime on this CA.
 */
export async function tokenTrackedWallets(
  ca: string,
): Promise<{ wallet: string; label: string; netSol: number; lastTs: Date }[]> {
  const rows = await getDb().execute(sql`
    SELECT
      we.wallet AS wallet,
      w.label AS label,
      COALESCE(SUM(CASE WHEN we.side = 'buy' THEN we.sol_amount ELSE -we.sol_amount END), 0) AS "netSol",
      MAX(we.ts) AS "lastTs"
    FROM wallet_events we
    JOIN wallets w ON w.address = we.wallet
    WHERE we.token_ca = ${ca} AND w.active = true
    GROUP BY we.wallet, w.label
    ORDER BY "lastTs" DESC
  `);

  return (rows as unknown as any[]).map((r) => ({
    wallet: r.wallet as string,
    label: r.label as string,
    netSol: Number(r.netSol),
    lastTs: new Date(r.lastTs),
  }));
}

/** Convergence input: BUY events in the trailing window, active tracked wallets only. */
export async function recentBuyEvents(
  windowHours: number,
): Promise<{ tokenCa: string; wallet: string; ts: Date }[]> {
  const rows = await getDb().execute(sql`
    SELECT we.token_ca AS "tokenCa", we.wallet AS wallet, we.ts AS ts
    FROM wallet_events we
    JOIN wallets w ON w.address = we.wallet
    WHERE we.side = 'buy'
      AND w.active = true
      AND we.ts >= now() - make_interval(hours => ${windowHours})
    ORDER BY we.ts DESC
  `);

  return (rows as unknown as any[]).map((r) => ({
    tokenCa: r.tokenCa as string,
    wallet: r.wallet as string,
    ts: new Date(r.ts),
  }));
}

/**
 * Pure ranking core of harvestCandidates: given raw swaps (any wallets, any tokens --
 * caller has already scoped to one CA's tx history) and a set of already-tracked
 * wallet addresses to exclude, group per-wallet, compute firstBuyTs (earliest buy)
 * and realizedSol (sells - buys) over the fetched window, then rank earliest-buyer
 * first (tie-break: highest realized profit), capped.
 *
 * "Earliest buyer" is relative to whatever window the caller fetched -- see
 * harvestCandidates below, which currently passes a single newest-50-swaps
 * page. This ranks recent traders, not necessarily the token's lifetime-
 * earliest buyers.
 */
export function rankHarvestCandidates(
  swaps: WalletSwap[],
  tracked: Set<string>,
  cap: number,
): { address: string; firstBuyTs: Date; realizedSol: number }[] {
  const byWallet = new Map<string, { firstBuyTs: Date | null; realizedSol: number }>();

  for (const s of swaps) {
    if (tracked.has(s.wallet)) continue;
    let entry = byWallet.get(s.wallet);
    if (!entry) {
      entry = { firstBuyTs: null, realizedSol: 0 };
      byWallet.set(s.wallet, entry);
    }
    if (s.side === 'buy') {
      entry.realizedSol -= s.solAmount;
      if (!entry.firstBuyTs || s.ts < entry.firstBuyTs) entry.firstBuyTs = s.ts;
    } else {
      entry.realizedSol += s.solAmount;
    }
  }

  const candidates = Array.from(byWallet.entries())
    .filter((e): e is [string, { firstBuyTs: Date; realizedSol: number }] => e[1].firstBuyTs !== null)
    .map(([address, v]) => ({ address, firstBuyTs: v.firstBuyTs, realizedSol: v.realizedSol }));

  candidates.sort((a, b) => {
    const byTime = a.firstBuyTs.getTime() - b.firstBuyTs.getTime();
    if (byTime !== 0) return byTime;
    return b.realizedSol - a.realizedSol;
  });

  return candidates.slice(0, Math.max(0, cap));
}

/**
 * Recent-trader harvest scan for a token: pulls a single page (newest 50 swaps) of
 * the mint's own enhanced SWAP history (the Helius addresses/{X}/transactions
 * endpoint works for any address, mint or wallet), reconstructs each tx's
 * wallet-owned swap leg via its feePayer, and ranks un-tracked wallets by earliest
 * entry / best realized profit within that page. [] (no throw) when Helius is
 * disabled or the fetch fails.
 *
 * Honesty note: this is "recent traders", not the token's lifetime-earliest
 * buyers -- a single 50-swap page from a busy mint may not reach back to launch
 * at all. Paginating further back is future work (see rankHarvestCandidates).
 */
export async function harvestCandidates(
  ca: string,
  helius: HeliusAdapter,
  cap = 20,
): Promise<{ address: string; firstBuyTs: Date; realizedSol: number }[]> {
  const res = await helius.fetchWalletTransactions(ca);
  if (res.status !== 'ok') return [];

  const txs = res.data.txs as { feePayer?: string }[];
  const swaps: WalletSwap[] = [];
  for (const tx of txs) {
    const feePayer = tx?.feePayer;
    if (!feePayer) continue;
    swaps.push(...parseWalletSwaps([tx], feePayer));
  }

  const tracked = new Set((await listWallets()).map((w) => w.address));
  return rankHarvestCandidates(swaps, tracked, cap);
}
