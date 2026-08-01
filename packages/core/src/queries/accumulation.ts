import { sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import type { AccumInput, AccumulationResult } from '../scoring/accumulation.js';

/**
 * Accumulation-detector targets: active-universe tokens (latest snapshot <48h) whose latest
 * snapshot mcap falls in [mcapMin, mcapMax], plus watchlisted tokens regardless of band --
 * SAME semantic as `holderSamplerTargets` (see dashboard.ts), applied deliberately rather than
 * by default: a watchlisted token with no fresh snapshot has no fresh series to build either
 * (accumulationSeries would just come back empty), so restricting the active-universe check to
 * BOTH bands buys nothing except a wasted detector run -- there is no case where a token could
 * usefully be detected on but would be excluded by this filter. Ordered least-recently-checked
 * first (max(accumulation_checks.ts) ASC NULLS FIRST) so a capped per-cycle batch rotates
 * through the whole target set over time; never-checked tokens sort first.
 *
 * Note: the design's "≥ minHolderSamples holder samples" readiness pre-filter was intentionally
 * dropped from this target set -- the detector runs unconditionally on every targeted token and
 * simply records an insufficient-data check (all conditions unmet, status 'none') when a token
 * doesn't yet have enough history. That's ~2.4k extra rows/day at the current band size, which
 * ages out under the existing 14d accumulation_checks retention.
 */
export async function accumulationTargets(cap = 60, mcapMin: number, mcapMax: number): Promise<string[]> {
  const n = Math.max(1, Math.min(500, Math.floor(cap)));
  const rows = await getDb().execute(sql`
    SELECT t.ca
    FROM tokens t
    JOIN LATERAL (
      SELECT s.mcap FROM token_snapshots s WHERE s.token_ca = t.ca ORDER BY s.ts DESC LIMIT 1
    ) sn ON true
    WHERE EXISTS (SELECT 1 FROM token_snapshots sx
                  WHERE sx.token_ca = t.ca AND sx.ts > now() - interval '48 hours')
      AND (t.watchlist = true OR (sn.mcap >= ${mcapMin} AND sn.mcap <= ${mcapMax}))
    ORDER BY (SELECT max(a.ts) FROM accumulation_checks a WHERE a.token_ca = t.ca) ASC NULLS FIRST
    LIMIT ${n}
  `);
  return (rows as unknown as any[]).map((r) => r.ca as string);
}

/**
 * Builds a fully-windowed `AccumInput` for `detectAccumulation` -- per that module's
 * CALLER-MUST-PRE-WINDOW contract, every series here (points, holders, top10Pct) is filtered to
 * `ts >= now() - windowH hours` at the query level; the detector does no windowing of its own.
 *
 * `tracked`: netInflowSol mirrors `walletTokenAggregates`'s fixed 24h buy-sol-minus-sell-sol
 * figure (a stable smart-money signal independent of the detector's own window), while
 * buyClips/topWalletSells count tracked BUY/SELL events inside the SAME windowH used for the
 * rest of the series (consistent with how the detector reasons about "this window"). Both are
 * restricted to currently-active wallets, consistent with the rest of the wallet-aggregate
 * queries. `tracked` is null when there are no tracked-wallet events at all for this CA inside
 * windowH -- not when they merely net to zero (zero is a value; null is "nothing observed").
 */
export async function accumulationSeries(ca: string, windowH: number): Promise<AccumInput> {
  const db = getDb();

  const [pointRows, holderRows, top10Rows, trackedRows] = await Promise.all([
    db.execute(sql`
      SELECT ts, price_usd AS price, liquidity_usd AS liquidity, volume_24h AS volume,
        buys_24h AS buys, sells_24h AS sells
      FROM token_snapshots
      WHERE token_ca = ${ca} AND ts >= now() - make_interval(hours => ${windowH})
      ORDER BY ts ASC
    `),
    db.execute(sql`
      SELECT ts, holders
      FROM holder_samples
      WHERE token_ca = ${ca} AND ts >= now() - make_interval(hours => ${windowH})
      ORDER BY ts ASC
    `),
    db.execute(sql`
      SELECT ts, top10_holder_pct AS pct
      FROM safety_checks
      WHERE token_ca = ${ca} AND top10_holder_pct IS NOT NULL
        AND ts >= now() - make_interval(hours => ${windowH})
      ORDER BY ts ASC
    `),
    db.execute(sql`
      WITH win AS (
        SELECT we.side, we.sol_amount
        FROM wallet_events we
        JOIN wallets w ON w.address = we.wallet AND w.active = true
        WHERE we.token_ca = ${ca} AND we.ts >= now() - make_interval(hours => ${windowH})
      ),
      inflow24h AS (
        SELECT COALESCE(SUM(CASE WHEN we.side = 'buy' THEN we.sol_amount ELSE -we.sol_amount END), 0) AS net
        FROM wallet_events we
        JOIN wallets w ON w.address = we.wallet AND w.active = true
        WHERE we.token_ca = ${ca} AND we.ts >= now() - interval '24 hours'
      )
      SELECT
        (SELECT net FROM inflow24h) AS "netInflowSol",
        (SELECT count(*) FROM win WHERE side = 'buy')::int AS "buyClips",
        (SELECT count(*) FROM win WHERE side = 'sell')::int AS "topWalletSells",
        (SELECT count(*) FROM win)::int AS "eventsInWindow"
    `),
  ]);

  const points = (pointRows as unknown as any[]).map((r) => ({
    ts: new Date(r.ts),
    price: r.price != null ? Number(r.price) : null,
    liquidity: r.liquidity != null ? Number(r.liquidity) : null,
    volume: r.volume != null ? Number(r.volume) : null,
    buys: r.buys != null ? Number(r.buys) : null,
    sells: r.sells != null ? Number(r.sells) : null,
  }));

  const holders = (holderRows as unknown as any[]).map((r) => ({
    ts: new Date(r.ts),
    holders: Number(r.holders),
  }));

  const top10Pct = (top10Rows as unknown as any[]).map((r) => ({
    ts: new Date(r.ts),
    pct: Number(r.pct),
  }));

  const trackedRow = (trackedRows as unknown as any[])[0];
  const tracked =
    trackedRow && Number(trackedRow.eventsInWindow) > 0
      ? {
          netInflowSol: Number(trackedRow.netInflowSol),
          buyClips: Number(trackedRow.buyClips),
          topWalletSells: Number(trackedRow.topWalletSells),
        }
      : null;

  return { points, holders, top10Pct, tracked };
}

/**
 * Per-CA latest accumulation_checks status + the previous check's status (second-latest), for
 * transition detection (see `evaluateAccumulationTransitions`). A CA with only one check ever
 * gets `prevStatus: null`. Empty input returns an empty Map without querying (consistent with
 * `walletTokenAggregates`).
 */
export async function latestAccumStatuses(
  cas: string[],
): Promise<Map<string, { status: string; prevStatus: string | null }>> {
  const out = new Map<string, { status: string; prevStatus: string | null }>();
  if (cas.length === 0) return out;

  const inList = sql.join(cas.map((c) => sql`${c}`), sql`, `);

  const rows = await getDb().execute(sql`
    WITH ranked AS (
      SELECT token_ca, status, ts,
        ROW_NUMBER() OVER (PARTITION BY token_ca ORDER BY ts DESC, id DESC) AS rn
      FROM accumulation_checks
      WHERE token_ca IN (${inList})
    )
    SELECT latest.token_ca AS "tokenCa", latest.status AS status, prev.status AS "prevStatus"
    FROM ranked latest
    LEFT JOIN ranked prev ON prev.token_ca = latest.token_ca AND prev.rn = latest.rn + 1
    WHERE latest.rn = 1
  `);

  for (const r of rows as unknown as any[]) {
    out.set(r.tokenCa as string, {
      status: r.status as string,
      prevStatus: (r.prevStatus as string | null) ?? null,
    });
  }
  return out;
}

/**
 * Same latest+previous-status shape as `latestAccumStatuses`, but over EVERY CA that has ever
 * had an accumulation check -- not just a caller-supplied list. This is the alerter's gather
 * query for `evaluateAccumulationTransitions`: rather than re-deriving the detector's banded
 * target set (which would couple the alerter to accumulation-sampler config it otherwise has no
 * reason to know about), it reads straight off accumulation_checks, whose rows already only
 * exist for tokens the detector targeted. The pure evaluator does the actual transition
 * filtering, so returning "all latest+prev pairs" here (most of which are steady-state and
 * won't fire) is cheap and correct.
 *
 * Bounded to `latest.ts > now() - 30 minutes` (~3 detector cycles at the 10min detector
 * cadence) so a token that transitioned into 'accumulation' and then leaves the detector's
 * band entirely (pumps past mcapMax, rugs below mcapMin, or ages out of the 48h active-universe
 * window) stops producing checks and DROPS OUT of this gather within ~30 minutes -- instead of
 * having its last (accumulation, prev=watch) pair returned forever. Without this bound, that
 * frozen pair re-enters `evaluateAccumulationTransitions` every call, and since its dedup key
 * (`accum:{ca}:{status}:{floor(now/6h)}`) rolls to a new value every 6h bucket, it would mint a
 * fresh alert every 6h indefinitely (bounded only by the 14d alert retention).
 */
export async function recentAccumTransitions(): Promise<
  { tokenCa: string; status: string; prevStatus: string | null }[]
> {
  const rows = await getDb().execute(sql`
    WITH ranked AS (
      SELECT token_ca, status, ts,
        ROW_NUMBER() OVER (PARTITION BY token_ca ORDER BY ts DESC, id DESC) AS rn
      FROM accumulation_checks
    )
    SELECT latest.token_ca AS "tokenCa", latest.status AS status, prev.status AS "prevStatus"
    FROM ranked latest
    LEFT JOIN ranked prev ON prev.token_ca = latest.token_ca AND prev.rn = latest.rn + 1
    WHERE latest.rn = 1 AND latest.ts > now() - interval '30 minutes'
  `);

  return (rows as unknown as any[]).map((r) => ({
    tokenCa: r.tokenCa as string,
    status: r.status as string,
    prevStatus: (r.prevStatus as string | null) ?? null,
  }));
}

export interface AccumRow {
  status: AccumulationResult['status'];
  conditions: AccumulationResult['conditions'];
  redFlags: string[];
  windowH: number;
  ts: Date;
}

/** Full latest accumulation_checks row for a CA -- the detail page's condition checklist (Task 6). */
export async function latestAccumulationCheck(ca: string): Promise<AccumRow | null> {
  const rows = await getDb().execute(sql`
    SELECT status, conditions, red_flags AS "redFlags", window_h AS "windowH", ts
    FROM accumulation_checks
    WHERE token_ca = ${ca}
    ORDER BY ts DESC
    LIMIT 1
  `);
  const r = (rows as unknown as any[])[0];
  if (!r) return null;
  return {
    status: r.status as AccumulationResult['status'],
    conditions: r.conditions as AccumulationResult['conditions'],
    redFlags: (r.redFlags as string[] | null) ?? [],
    windowH: Number(r.windowH),
    ts: new Date(r.ts),
  };
}
