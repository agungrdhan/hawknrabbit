import { describe, it, expect, afterAll } from 'vitest';
import { getDb, closeDb } from './client.js';
import { tokens } from './schema.js';
import { eq } from 'drizzle-orm';

describe('schema integration (requires local Postgres + migrations)', () => {
  afterAll(async () => { await closeDb(); });

  it('inserts and reads back a token', async () => {
    const db = getDb();
    const ca = 'TEST_' + 'x'.repeat(10);
    await db.delete(tokens).where(eq(tokens.ca, ca));
    await db.insert(tokens).values({ ca, name: 'Test', symbol: 'TST' });
    const rows = await db.select().from(tokens).where(eq(tokens.ca, ca));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.symbol).toBe('TST');
    await db.delete(tokens).where(eq(tokens.ca, ca));
  });
});
