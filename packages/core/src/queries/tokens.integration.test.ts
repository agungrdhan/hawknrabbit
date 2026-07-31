import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { getDb, closeDb } from '../db/client.js';
import { tokens, safetyChecks } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { latestSafetyByToken, failedSafetyList } from './tokens.js';

const ca = 'QUERY_CA_1';

describe('safety queries (requires local Postgres + migrations)', () => {
  beforeAll(async () => {
    const db = getDb();
    await db.delete(safetyChecks).where(eq(safetyChecks.tokenCa, ca));
    await db.delete(tokens).where(eq(tokens.ca, ca));
    await db.insert(tokens).values({ ca, name: 'Q', symbol: 'Q' });
    // older row: passed=true ; newer row: passed=false -> latest should win
    await db.insert(safetyChecks).values({
      tokenCa: ca, ts: new Date('2026-07-30T00:00:00Z'),
      lpLockedOrBurned: 'pass', mintRevoked: 'pass', freezeRevoked: 'pass',
      honeypot: 'pass', supplyConcentration: 'pass', top10HolderPct: 10,
      passed: true, failReasons: [],
    });
    await db.insert(safetyChecks).values({
      tokenCa: ca, ts: new Date('2026-07-30T01:00:00Z'),
      lpLockedOrBurned: 'pass', mintRevoked: 'fail', freezeRevoked: 'pass',
      honeypot: 'pass', supplyConcentration: 'pass', top10HolderPct: 10,
      passed: false, failReasons: ['mint authority not revoked'],
    });
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(safetyChecks).where(eq(safetyChecks.tokenCa, ca));
    await db.delete(tokens).where(eq(tokens.ca, ca));
    await closeDb();
  });

  it('returns the most recent safety row per token', async () => {
    const rows = (await latestSafetyByToken()).filter((r) => r.ca === ca);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.passed).toBe(false);
    expect(rows[0]?.failReasons).toContain('mint authority not revoked');
  });

  it('includes the token in the failed list', async () => {
    const failed = (await failedSafetyList()).filter((r) => r.ca === ca);
    expect(failed).toHaveLength(1);
  });
});
