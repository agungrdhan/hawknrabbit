import { describe, it, expect, afterAll } from 'vitest';
import { getDb, closeDb } from '../db/client.js';
import { tokens } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { updateNarrative } from './narrative.js';
import { setWatchlist } from './watchlist.js';

const ca = 'NARR_CA_1';
describe('updateNarrative (requires Postgres + migrations)', () => {
  afterAll(async () => {
    await getDb().delete(tokens).where(eq(tokens.ca, ca));
    await closeDb();
  });
  it('updates only provided fields', async () => {
    const db = getDb();
    await db.delete(tokens).where(eq(tokens.ca, ca));
    await db.insert(tokens).values({ ca, name: 'N', symbol: 'N' });
    await updateNarrative(ca, { note: 'strong meta', score: 70, watchlist: true });
    const rows = await db.select().from(tokens).where(eq(tokens.ca, ca));
    expect(rows[0]?.narrativeNote).toBe('strong meta');
    expect(rows[0]?.narrativeScore).toBe(70);
    expect(rows[0]?.watchlist).toBe(true);
  });

  it('note-only save with an UNCHANGED watchlist value leaves the baseline untouched', async () => {
    const db = getDb();
    await db.delete(tokens).where(eq(tokens.ca, ca));
    await db.insert(tokens).values({ ca, name: 'N', symbol: 'N' });
    await setWatchlist(ca, true);
    const [before] = await db.select().from(tokens).where(eq(tokens.ca, ca));

    await updateNarrative(ca, { note: 'same star, just a note edit', watchlist: true });

    const [after] = await db.select().from(tokens).where(eq(tokens.ca, ca));
    expect(after!.narrativeNote).toBe('same star, just a note edit');
    expect(after!.watchlist).toBe(true);
    expect(after!.watchlistedAt?.getTime()).toBe(before!.watchlistedAt?.getTime());
    expect(after!.watchPriceUsd).toBe(before!.watchPriceUsd);
  });

  it('a CHANGED watchlist value (unstar via narrative save) clears the baseline', async () => {
    const db = getDb();
    await db.delete(tokens).where(eq(tokens.ca, ca));
    await db.insert(tokens).values({ ca, name: 'N', symbol: 'N' });
    await setWatchlist(ca, true);

    await updateNarrative(ca, { watchlist: false });

    const [row] = await db.select().from(tokens).where(eq(tokens.ca, ca));
    expect(row!.watchlist).toBe(false);
    expect(row!.watchlistedAt).toBeNull();
    expect(row!.watchPriceUsd).toBeNull();
  });
});
