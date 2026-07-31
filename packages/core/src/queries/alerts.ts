import { sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';

/**
 * Momentum breakout input: per token with >=2 score_history rows inside the
 * trailing window, (latest conviction - oldest-in-window conviction). Tokens
 * with fewer than 2 rows in the window have no delta to compute and are
 * excluded entirely (not zero -- absent).
 *
 * Guarded against hard-failed and re-scored tokens: both endpoints must be
 * non-hard-failing (a token that just failed a hard gate shouldn't fire a
 * momentum alert off its last-good score), and their `availability` must be
 * identical (a rising conviction that's really just more sub-scores coming
 * online -- not real momentum -- shouldn't fire either).
 */
export async function momentumBreakouts(
  windowH: number,
  minDelta: number,
): Promise<{ tokenCa: string; momentum: number }[]> {
  const rows = await getDb().execute(sql`
    WITH windowed AS (
      SELECT
        token_ca, conviction, ts, hard_fail, availability,
        ROW_NUMBER() OVER (PARTITION BY token_ca ORDER BY ts DESC) AS rn_desc,
        ROW_NUMBER() OVER (PARTITION BY token_ca ORDER BY ts ASC) AS rn_asc,
        COUNT(*) OVER (PARTITION BY token_ca) AS cnt
      FROM score_history
      WHERE ts >= now() - make_interval(hours => ${windowH})
    )
    SELECT
      latest.token_ca AS "tokenCa",
      (latest.conviction - oldest.conviction) AS momentum
    FROM windowed latest
    JOIN windowed oldest ON oldest.token_ca = latest.token_ca AND oldest.rn_asc = 1
    WHERE latest.rn_desc = 1
      AND latest.cnt >= 2
      AND (latest.conviction - oldest.conviction) >= ${minDelta}
      AND latest.hard_fail = false
      AND oldest.hard_fail = false
      AND latest.availability = oldest.availability
  `);

  return (rows as unknown as any[]).map((r) => ({
    tokenCa: r.tokenCa as string,
    momentum: Number(r.momentum),
  }));
}

/**
 * Watchlisted tokens whose LATEST safety_checks row has non-empty fail
 * reasons while the PREVIOUS row (if any) had none -- i.e. a fresh
 * pass-to-fail transition, not a token that's simply been failing all
 * along. prevPassedTs is that previous row's ts (null when this is the
 * token's first-ever safety check).
 */
export async function watchlistSafetyBreaks(): Promise<
  { tokenCa: string; failedAt: Date; failReasons: string[]; prevPassedTs: Date | null }[]
> {
  const rows = await getDb().execute(sql`
    SELECT
      t.ca AS "tokenCa",
      latest.ts AS "failedAt",
      latest.fail_reasons AS "failReasons",
      prev.ts AS "prevPassedTs"
    FROM tokens t
    JOIN LATERAL (
      SELECT * FROM safety_checks f WHERE f.token_ca = t.ca ORDER BY f.ts DESC LIMIT 1
    ) latest ON true
    LEFT JOIN LATERAL (
      SELECT * FROM safety_checks f
      WHERE f.token_ca = t.ca AND f.ts < latest.ts
      ORDER BY f.ts DESC LIMIT 1
    ) prev ON true
    WHERE t.watchlist = true
      AND latest.fail_reasons != '[]'::jsonb
      AND (prev.ts IS NULL OR prev.fail_reasons = '[]'::jsonb)
  `);

  return (rows as unknown as any[]).map((r) => ({
    tokenCa: r.tokenCa as string,
    failedAt: new Date(r.failedAt),
    failReasons: (r.failReasons as string[] | null) ?? [],
    prevPassedTs: r.prevPassedTs ? new Date(r.prevPassedTs) : null,
  }));
}
