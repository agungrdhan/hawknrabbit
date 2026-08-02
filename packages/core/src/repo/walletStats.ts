import { inArray } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { tokens, walletStats } from '../db/schema.js';
import type { GmgnTokenStats } from '../adapters/gmgn.js';

/** Newest-first shape consumed by the quality engine (queries fill it from wallet_stats). */
export interface GmgnStatsRow {
  ts: Date;
  topHoldersPct: number | null; bundlerPct: number | null; phishingPct: number | null;
  insidersPct: number | null; holders: number | null;
  freshWallets: number | null; bundledWallets: number | null;
}

export async function insertWalletStats(ca: string, s: Omit<GmgnTokenStats, 'raw'>): Promise<void> {
  await getDb().insert(walletStats).values({
    tokenCa: ca,
    topHoldersPct: s.topHoldersPct, bundlerPct: s.bundlerPct, phishingPct: s.phishingPct,
    insidersPct: s.insidersPct, holders: s.holders,
    freshWallets: s.freshWallets, bundledWallets: s.bundledWallets,
  });
}

/** Stamp a gmgn ATTEMPT (success or not) — gmgnStatsTargets rotates on this. */
export async function markGmgnAttempts(cas: string[], at: Date = new Date()): Promise<void> {
  if (cas.length === 0) return;
  await getDb().update(tokens).set({ lastGmgnAttemptAt: at }).where(inArray(tokens.ca, cas));
}
