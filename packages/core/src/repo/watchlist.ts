import { sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';

/** THE single watchlist mutation path: starring captures the price baseline in the same
 *  statement (latest snapshot price, may be null — honest); unstarring clears it so a
 *  re-star starts fresh. Never mutate tokens.watchlist anywhere else. */
export async function setWatchlist(ca: string, on: boolean): Promise<void> {
  if (on) {
    await getDb().execute(sql`
      UPDATE tokens SET watchlist = true, watchlisted_at = now(),
        watch_price_usd = (SELECT s.price_usd FROM token_snapshots s
                           WHERE s.token_ca = ${ca} ORDER BY s.ts DESC, s.id DESC LIMIT 1)
      WHERE ca = ${ca}
    `);
  } else {
    await getDb().execute(sql`
      UPDATE tokens SET watchlist = false, watchlisted_at = NULL, watch_price_usd = NULL
      WHERE ca = ${ca}
    `);
  }
}
