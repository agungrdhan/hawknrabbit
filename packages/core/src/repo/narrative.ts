import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { tokens } from '../db/schema.js';
import { setWatchlist } from './watchlist.js';

export interface NarrativeUpdate {
  note?: string | null;
  score?: number | null;
  watchlist?: boolean;
}

/** Narrative note/score save. The watchlist column is NEVER set here — a CHANGED
 *  watchlist value is delegated to setWatchlist() (the single baseline-mutation path);
 *  an unchanged value is a no-op that leaves watchlisted_at/watch_price_usd untouched. */
export async function updateNarrative(ca: string, u: NarrativeUpdate): Promise<void> {
  const set: Record<string, unknown> = {};
  if ('note' in u) set.narrativeNote = u.note ?? null;
  if ('score' in u) set.narrativeScore = u.score ?? null;
  if (Object.keys(set).length > 0) {
    await getDb().update(tokens).set(set).where(eq(tokens.ca, ca));
  }
  if ('watchlist' in u) {
    const [row] = await getDb().select({ watchlist: tokens.watchlist }).from(tokens).where(eq(tokens.ca, ca));
    if (row && row.watchlist !== u.watchlist) {
      await setWatchlist(ca, u.watchlist!);
    }
  }
}
