import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import { tokens, scoreHistory, safetyChecks, configVersions, alerts } from '../db/schema.js';
import { momentumBreakouts, watchlistSafetyBreaks } from './alerts.js';
import { insertAlerts, listAlerts, ackAlert, unreadAlertCount } from '../repo/alerts.js';
import type { AlertCandidate } from '../alerts/evaluators.js';

const CONFIG_VERSION = 'ITEST_ALERTS_V1';

const CA_MOMENTUM_UP = 'ITEST_ALERT_CA_MOMENTUM_UP';     // 2 rows, big delta -> fires
const CA_MOMENTUM_FLAT = 'ITEST_ALERT_CA_MOMENTUM_FLAT'; // 2 rows, small delta -> excluded
const CA_MOMENTUM_SINGLE = 'ITEST_ALERT_CA_MOMENTUM_SINGLE'; // 1 row in window -> excluded (no delta to compute)
const CA_MOMENTUM_HARD_FAIL = 'ITEST_ALERT_CA_MOMENTUM_HARD_FAIL'; // big delta, but oldest row hard-failed -> excluded
const CA_MOMENTUM_AVAILABILITY_SHIFT = 'ITEST_ALERT_CA_MOMENTUM_AVAIL_SHIFT'; // big delta, but availability changed -> excluded

const CA_SAFETY_BREAK = 'ITEST_ALERT_CA_SAFETY_BREAK';     // watchlisted, pass -> fail transition
const CA_SAFETY_ALWAYS_FAILED = 'ITEST_ALERT_CA_ALWAYS_FAILED'; // watchlisted, fail -> fail (no transition)
const CA_SAFETY_NOT_WATCHLISTED = 'ITEST_ALERT_CA_NOT_WATCHLISTED'; // pass -> fail but not watchlisted

const ALL_CAS = [
  CA_MOMENTUM_UP, CA_MOMENTUM_FLAT, CA_MOMENTUM_SINGLE,
  CA_MOMENTUM_HARD_FAIL, CA_MOMENTUM_AVAILABILITY_SHIFT,
  CA_SAFETY_BREAK, CA_SAFETY_ALWAYS_FAILED, CA_SAFETY_NOT_WATCHLISTED,
];

const now = new Date();
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600_000);

function scoreRow(
  tokenCa: string,
  ts: Date,
  conviction: number,
  overrides: { hardFail?: boolean; availability?: object } = {},
) {
  return {
    tokenCa, ts, conviction,
    subScores: {}, availability: overrides.availability ?? {}, completeness: {}, gates: {},
    marketMultiplier: 1, hardFail: overrides.hardFail ?? false, configVersion: CONFIG_VERSION,
  };
}

function safetyRow(tokenCa: string, ts: Date, passed: boolean, failReasons: string[]) {
  return {
    tokenCa, ts,
    lpLockedOrBurned: passed ? 'pass' : 'fail',
    mintRevoked: 'pass', freezeRevoked: 'pass', honeypot: 'pass', supplyConcentration: 'pass',
    top10HolderPct: 10, passed, failReasons,
  };
}

describe('alert queries + repo (requires local Postgres + migrations)', () => {
  beforeAll(async () => {
    const db = getDb();
    await db.insert(configVersions).values({ version: CONFIG_VERSION, weightsThresholds: {}, active: false })
      .onConflictDoNothing({ target: configVersions.version });

    await db.insert(tokens).values(ALL_CAS.map((ca) => ({
      ca, name: ca, symbol: ca,
      watchlist: [CA_SAFETY_BREAK, CA_SAFETY_ALWAYS_FAILED].includes(ca),
    })));

    await db.insert(scoreHistory).values([
      scoreRow(CA_MOMENTUM_UP, hoursAgo(5), 30),
      scoreRow(CA_MOMENTUM_UP, hoursAgo(1), 60), // delta = 30
      scoreRow(CA_MOMENTUM_FLAT, hoursAgo(5), 50),
      scoreRow(CA_MOMENTUM_FLAT, hoursAgo(1), 55), // delta = 5, below threshold
      scoreRow(CA_MOMENTUM_SINGLE, hoursAgo(1), 90), // only 1 row in window
      // oldest row hard-failed; latest didn't -- delta clears minDelta but must still be excluded.
      scoreRow(CA_MOMENTUM_HARD_FAIL, hoursAgo(5), 30, { hardFail: true }),
      scoreRow(CA_MOMENTUM_HARD_FAIL, hoursAgo(1), 60, { hardFail: false }),
      // availability changed between the two rows -- the delta reflects more sub-scores
      // coming online, not real momentum -- must still be excluded.
      scoreRow(CA_MOMENTUM_AVAILABILITY_SHIFT, hoursAgo(5), 30, { availability: { social: false } }),
      scoreRow(CA_MOMENTUM_AVAILABILITY_SHIFT, hoursAgo(1), 60, { availability: { social: true } }),
    ]);

    await db.insert(safetyChecks).values([
      // CA_SAFETY_BREAK: passed -> failed (fresh transition)
      safetyRow(CA_SAFETY_BREAK, hoursAgo(3), true, []),
      safetyRow(CA_SAFETY_BREAK, hoursAgo(1), false, ['honeypot']),
      // CA_SAFETY_ALWAYS_FAILED: failed -> failed (no transition, must be excluded)
      safetyRow(CA_SAFETY_ALWAYS_FAILED, hoursAgo(3), false, ['mint authority not revoked']),
      safetyRow(CA_SAFETY_ALWAYS_FAILED, hoursAgo(1), false, ['mint authority not revoked']),
      // CA_SAFETY_NOT_WATCHLISTED: passed -> failed, but not watchlisted -> excluded
      safetyRow(CA_SAFETY_NOT_WATCHLISTED, hoursAgo(3), true, []),
      safetyRow(CA_SAFETY_NOT_WATCHLISTED, hoursAgo(1), false, ['honeypot']),
    ]);
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(alerts).where(inArray(alerts.tokenCa, ALL_CAS));
    await db.delete(safetyChecks).where(inArray(safetyChecks.tokenCa, ALL_CAS));
    await db.delete(scoreHistory).where(inArray(scoreHistory.tokenCa, ALL_CAS));
    await db.delete(tokens).where(inArray(tokens.ca, ALL_CAS));
    await db.delete(configVersions).where(eq(configVersions.version, CONFIG_VERSION));
    await closeDb();
  });

  it('momentumBreakouts: fires only for the token whose window delta clears minDelta', async () => {
    const rows = await momentumBreakouts(6, 20);
    const byCa = new Map(rows.map((r) => [r.tokenCa, r.momentum]));
    expect(byCa.get(CA_MOMENTUM_UP)).toBeCloseTo(30);
    expect(byCa.has(CA_MOMENTUM_FLAT)).toBe(false);
    expect(byCa.has(CA_MOMENTUM_SINGLE)).toBe(false);
  });

  it('momentumBreakouts: excludes a token whose oldest-in-window row hard-failed, even with a qualifying delta', async () => {
    const rows = await momentumBreakouts(6, 20);
    const cas = rows.map((r) => r.tokenCa);
    expect(cas).not.toContain(CA_MOMENTUM_HARD_FAIL);
  });

  it('momentumBreakouts: excludes a token whose availability shifted between the two rows, even with a qualifying delta', async () => {
    const rows = await momentumBreakouts(6, 20);
    const cas = rows.map((r) => r.tokenCa);
    expect(cas).not.toContain(CA_MOMENTUM_AVAILABILITY_SHIFT);
  });

  it('watchlistSafetyBreaks: only the watchlisted pass->fail transition is returned', async () => {
    const rows = await watchlistSafetyBreaks();
    const cas = rows.map((r) => r.tokenCa);
    expect(cas).toContain(CA_SAFETY_BREAK);
    expect(cas).not.toContain(CA_SAFETY_ALWAYS_FAILED);
    expect(cas).not.toContain(CA_SAFETY_NOT_WATCHLISTED);

    const breakRow = rows.find((r) => r.tokenCa === CA_SAFETY_BREAK)!;
    expect(breakRow.failReasons).toEqual(['honeypot']);
    expect(breakRow.prevPassedTs).not.toBeNull();
  });

  it('insertAlerts: dedup-safe insert returns only genuinely-new candidates; repeat insert returns none', async () => {
    const cands: AlertCandidate[] = [
      { type: 'safety_break', tokenCa: CA_SAFETY_BREAK, dedupKey: 'ITEST_DEDUP_1', payload: { reasons: ['honeypot'], priority: 'high' } },
    ];

    const first = await insertAlerts(cands);
    expect(first).toHaveLength(1);

    const second = await insertAlerts(cands); // same dedupKey -> conflict -> filtered out
    expect(second).toHaveLength(0);

    const listed = await listAlerts(1000);
    const row = listed.find((r) => r.dedupKey === 'ITEST_DEDUP_1');
    expect(row).toBeDefined();
    expect(row!.acknowledged).toBe(false);

    const before = await unreadAlertCount();
    await ackAlert(row!.id);
    const after = await unreadAlertCount();
    expect(after).toBe(before - 1);
  });

  it('insertAlerts: empty input returns [] without querying', async () => {
    expect(await insertAlerts([])).toEqual([]);
  });
});
