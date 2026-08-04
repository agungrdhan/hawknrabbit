import { sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';

/** Raise the high-water ATH (never lowers) and stamp the once-ever backfill. */
export async function applyAthBackfill(ca: string, athMcap: number): Promise<void> {
  await getDb().execute(sql`
    UPDATE tokens SET ath_mcap_observed = GREATEST(COALESCE(ath_mcap_observed, 0), ${athMcap}),
                      ath_backfilled_at = now()
    WHERE ca = ${ca}
  `);
}

/** Stamp an attempt that yielded a usable-but-empty response — never refetch such tokens. */
export async function markAthBackfillAttempt(ca: string): Promise<void> {
  await getDb().execute(sql`UPDATE tokens SET ath_backfilled_at = now() WHERE ca = ${ca}`);
}

/** Never-backfilled, active, liquid tokens — most liquid first; carries the latest
 *  snapshot's mcap/price so the backfill job can derive supply without a second query. */
export async function athBackfillTargets(
  cap = 20, minLiquidityUsd = 20_000,
): Promise<Array<{ ca: string; mcap: number | null; priceUsd: number | null }>> {
  const n = Math.max(1, Math.min(500, Math.floor(cap)));
  const rows = await getDb().execute(sql`
    SELECT t.ca, sn.mcap, sn.price_usd AS "priceUsd"
    FROM tokens t
    JOIN LATERAL (
      SELECT s.mcap, s.price_usd, s.liquidity_usd FROM token_snapshots s
      WHERE s.token_ca = t.ca ORDER BY s.ts DESC, s.id DESC LIMIT 1
    ) sn ON true
    WHERE t.ath_backfilled_at IS NULL
      AND sn.liquidity_usd > ${minLiquidityUsd}
      AND EXISTS (SELECT 1 FROM token_snapshots sx
                  WHERE sx.token_ca = t.ca AND sx.ts > now() - interval '48 hours')
    ORDER BY sn.liquidity_usd DESC
    LIMIT ${n}
  `);
  return (rows as unknown as any[]).map((r) => ({ ca: r.ca, mcap: r.mcap, priceUsd: r.priceUsd }));
}
