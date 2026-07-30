import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { tokens } from '../db/schema.js';

export interface NarrativeUpdate {
  note?: string | null;
  score?: number | null;
  watchlist?: boolean;
}

export async function updateNarrative(ca: string, u: NarrativeUpdate): Promise<void> {
  const set: Record<string, unknown> = {};
  if ('note' in u) set.narrativeNote = u.note ?? null;
  if ('score' in u) set.narrativeScore = u.score ?? null;
  if ('watchlist' in u) set.watchlist = u.watchlist;
  if (Object.keys(set).length === 0) return;
  await getDb().update(tokens).set(set).where(eq(tokens.ca, ca));
}
