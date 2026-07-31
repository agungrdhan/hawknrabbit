import { desc, eq, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { alerts } from '../db/schema.js';
import type { AlertCandidate } from '../alerts/evaluators.js';

export type AlertRow = typeof alerts.$inferSelect;

/**
 * Insert candidates with ON CONFLICT (dedup_key) DO NOTHING, returning only
 * the ones that were genuinely new (i.e. weren't already in the table).
 * Callers use this to decide which alerts to actually deliver to Telegram --
 * a dedup collision means this exact alert already fired and was (or will
 * be) delivered, so it must not be re-sent.
 */
export async function insertAlerts(cands: AlertCandidate[]): Promise<AlertCandidate[]> {
  if (cands.length === 0) return [];

  const inserted = await getDb()
    .insert(alerts)
    .values(cands.map((c) => ({
      type: c.type,
      tokenCa: c.tokenCa,
      payload: c.payload,
      dedupKey: c.dedupKey,
    })))
    .onConflictDoNothing({ target: alerts.dedupKey })
    .returning({ dedupKey: alerts.dedupKey });

  const newKeys = new Set(inserted.map((r) => r.dedupKey));
  return cands.filter((c) => newKeys.has(c.dedupKey));
}

export async function listAlerts(limit = 100): Promise<AlertRow[]> {
  const n = Math.max(1, Math.min(1000, Math.floor(limit)));
  return getDb().select().from(alerts).orderBy(desc(alerts.ts)).limit(n);
}

export async function ackAlert(id: number): Promise<void> {
  await getDb().update(alerts).set({ acknowledged: true }).where(eq(alerts.id, id));
}

export async function unreadAlertCount(): Promise<number> {
  const rows = await getDb()
    .select({ n: sql<number>`count(*)::int` })
    .from(alerts)
    .where(eq(alerts.acknowledged, false));
  return rows[0]?.n ?? 0;
}
