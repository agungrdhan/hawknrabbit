import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { wallets, walletEvents } from '../db/schema.js';
import type { WalletSwap } from '../adapters/helius.js';

export type WalletRow = typeof wallets.$inferSelect;

const EVENT_CHUNK_SIZE = 500;

/** Insert-or-update a tracked wallet. Only fields explicitly provided are overwritten on conflict. */
export async function upsertWallet(w: {
  address: string;
  label?: string;
  source?: string;
  tags?: string[];
}): Promise<void> {
  const insertValues: typeof wallets.$inferInsert = { address: w.address };
  if (w.label !== undefined) insertValues.label = w.label;
  if (w.source !== undefined) insertValues.source = w.source;
  if (w.tags !== undefined) insertValues.tags = w.tags;

  const set: Record<string, unknown> = {};
  if (w.label !== undefined) set.label = w.label;
  if (w.source !== undefined) set.source = w.source;
  if (w.tags !== undefined) set.tags = w.tags;

  const db = getDb();
  if (Object.keys(set).length === 0) {
    await db.insert(wallets).values(insertValues).onConflictDoNothing({ target: wallets.address });
  } else {
    await db.insert(wallets).values(insertValues).onConflictDoUpdate({ target: wallets.address, set });
  }
}

export async function setWalletActive(address: string, active: boolean): Promise<void> {
  await getDb().update(wallets).set({ active }).where(eq(wallets.address, address));
}

/** Deletes the wallet's events first to satisfy the wallet_events -> wallets FK. */
export async function deleteWallet(address: string): Promise<void> {
  const db = getDb();
  await db.delete(walletEvents).where(eq(walletEvents.wallet, address));
  await db.delete(wallets).where(eq(wallets.address, address));
}

export async function listWallets(): Promise<WalletRow[]> {
  return getDb().select().from(wallets);
}

export async function updateWalletCursor(address: string, sig: string): Promise<void> {
  await getDb().update(wallets).set({ lastProcessedSig: sig }).where(eq(wallets.address, address));
}

/** ON CONFLICT (tx_sig) DO NOTHING; returns the count of rows actually inserted (dedupe-aware). */
export async function insertWalletEvents(events: WalletSwap[]): Promise<number> {
  if (events.length === 0) return 0;
  const db = getDb();
  let inserted = 0;
  for (let i = 0; i < events.length; i += EVENT_CHUNK_SIZE) {
    const chunk = events.slice(i, i + EVENT_CHUNK_SIZE);
    const rows = await db
      .insert(walletEvents)
      .values(
        chunk.map((e) => ({
          wallet: e.wallet,
          tokenCa: e.tokenCa,
          ts: e.ts,
          side: e.side,
          solAmount: e.solAmount,
          tokenAmount: e.tokenAmount,
          txSig: e.txSig,
        })),
      )
      .onConflictDoNothing({ target: walletEvents.txSig })
      .returning({ id: walletEvents.id });
    inserted += rows.length;
  }
  return inserted;
}
