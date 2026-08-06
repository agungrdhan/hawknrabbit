import { sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';

/** THE single watchlist mutation path: starring captures the price baseline in the same
 *  statement — but only from a snapshot taken within the last 15 minutes (a stale
 *  snapshot up to 48h old would freeze a wrong entry price, silently). Stale/no snapshot
 *  ⇒ baseline null; insertSnapshot (packages/core/src/repo/snapshots.ts) fills it in from
 *  the first fresh snapshot that lands after starring. Unstarring clears the baseline so a
 *  re-star starts fresh. Never mutate tokens.watchlist anywhere else.
 *  Returns whether a row was actually matched (false ⇒ unknown CA — callers 404 on this). */
export async function setWatchlist(ca: string, on: boolean): Promise<boolean> {
  if (on) {
    const result = await getDb().execute(sql`
      UPDATE tokens SET watchlist = true, watchlisted_at = now(),
        watch_price_usd = (SELECT s.price_usd FROM token_snapshots s
                           WHERE s.token_ca = ${ca} AND s.ts > now() - interval '15 minutes'
                           ORDER BY s.ts DESC, s.id DESC LIMIT 1)
      WHERE ca = ${ca}
      RETURNING ca
    `);
    return (result as unknown as unknown[]).length > 0;
  } else {
    const result = await getDb().execute(sql`
      UPDATE tokens SET watchlist = false, watchlisted_at = NULL, watch_price_usd = NULL
      WHERE ca = ${ca}
      RETURNING ca
    `);
    return (result as unknown as unknown[]).length > 0;
  }
}
