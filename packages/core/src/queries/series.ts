import { sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';

export type SeriesPoint = [tsMs: number, value: number];

export interface TokenSeries {
  hours: number;
  price: SeriesPoint[];
  liquidity: SeriesPoint[];
  volume: SeriesPoint[];
  holders: SeriesPoint[];
  conviction: SeriesPoint[];
  smartInflow: SeriesPoint[];
}

/**
 * Bucket a window into `buckets` fixed slots and average per slot, entirely in SQL.
 * The window start is computed in JS and passed in, so bucket math is deterministic
 * and testable; empty buckets are simply absent (no interpolation, per spec).
 *
 * `table` and `valueExpr` are interpolated via `sql.raw` -- safe only because both are
 * drawn from the fixed internal call sites below, never from caller input.
 *
 * `startIso` is a pre-stringified (`.toISOString()`) timestamp, not a raw `Date` --
 * drizzle's postgres-js driver registers identity (pass-through) serializers for the
 * timestamp/timestamptz OIDs (see `construct()` in `drizzle-orm/postgres-js/driver.js`),
 * so a `Date` interpolated directly into a raw `sql` template reaches postgres.js
 * unserialized and postgres.js's `str()` throws ("argument must be of type string...
 * Received an instance of Date"). Passing the ISO string sidesteps that path entirely.
 */
function bucketed(table: string, valueExpr: string, ca: string, startIso: string, bucketSec: number) {
  return getDb().execute(sql`
    SELECT floor(extract(epoch FROM (x.ts - ${startIso}::timestamptz)) / ${bucketSec})::int AS b,
           avg(${sql.raw(valueExpr)})::float AS v
    FROM ${sql.raw(table)} x
    WHERE x.token_ca = ${ca} AND x.ts > ${startIso}::timestamptz AND ${sql.raw(valueExpr)} IS NOT NULL
    GROUP BY b ORDER BY b
  `);
}

function toPoints(rows: unknown, startMs: number, bucketSec: number): SeriesPoint[] {
  return (rows as any[]).map((r) => [Math.round(startMs + (Number(r.b) + 0.5) * bucketSec * 1000), Number(r.v)]);
}

export async function tokenSeries(ca: string, hours: number, buckets = 300): Promise<TokenSeries> {
  const start = new Date(Date.now() - hours * 3600_000);
  const startMs = start.getTime();
  const startIso = start.toISOString();
  const bucketSec = (hours * 3600) / buckets;

  const [price, liquidity, volume, holders, conviction, inflowRows] = await Promise.all([
    bucketed('token_snapshots', 'x.price_usd', ca, startIso, bucketSec),
    bucketed('token_snapshots', 'x.liquidity_usd', ca, startIso, bucketSec),
    bucketed('token_snapshots', 'x.volume_24h', ca, startIso, bucketSec),
    bucketed('holder_samples', 'x.holders', ca, startIso, bucketSec),
    bucketed('score_history', 'x.conviction', ca, startIso, bucketSec),
    getDb().execute(sql`
      SELECT floor(extract(epoch FROM (e.ts - ${startIso}::timestamptz)) / ${bucketSec})::int AS b,
             sum(CASE e.side WHEN 'buy' THEN e.sol_amount ELSE -e.sol_amount END)::float AS v
      FROM wallet_events e
      JOIN wallets w ON w.address = e.wallet AND w.active = true
      WHERE e.token_ca = ${ca} AND e.ts > ${startIso}::timestamptz
      GROUP BY b ORDER BY b
    `),
  ]);

  // cumulative sum in JS: per-bucket net -> running total from window start
  const inflowArr = inflowRows as unknown as any[];
  let acc = 0;
  const smartInflow: SeriesPoint[] = inflowArr.map((r) => {
    acc += Number(r.v);
    return [Math.round(startMs + (Number(r.b) + 0.5) * bucketSec * 1000), acc];
  });
  // spec: smartInflow starts at 0 at window start, so a single-event token
  // doesn't render as an invisible one-point Area.
  if (inflowArr.length > 0) smartInflow.unshift([startMs, 0]);

  return {
    hours,
    price: toPoints(price, startMs, bucketSec),
    liquidity: toPoints(liquidity, startMs, bucketSec),
    volume: toPoints(volume, startMs, bucketSec),
    holders: toPoints(holders, startMs, bucketSec),
    conviction: toPoints(conviction, startMs, bucketSec),
    smartInflow,
  };
}

/**
 * One grouped statement for the whole dashboard page: 24h price per CA bucketed to
 * `buckets` slots. Returns oldest→newest averages; CAs with zero in-window snapshots
 * are absent from the map (row renders no sparkline).
 */
export async function sparklines(cas: string[], hours = 24, buckets = 30): Promise<Map<string, number[]>> {
  if (cas.length === 0) return new Map();
  const start = new Date(Date.now() - hours * 3600_000);
  const startIso = start.toISOString();
  const bucketSec = (hours * 3600) / buckets;
  const inList = sql.join(cas.map((c) => sql`${c}`), sql`, `);
  const rows = await getDb().execute(sql`
    SELECT s.token_ca AS ca,
           floor(extract(epoch FROM (s.ts - ${startIso}::timestamptz)) / ${bucketSec})::int AS b,
           avg(s.price_usd)::float AS v
    FROM token_snapshots s
    WHERE s.token_ca IN (${inList}) AND s.ts > ${startIso}::timestamptz AND s.price_usd IS NOT NULL
    GROUP BY s.token_ca, b ORDER BY s.token_ca, b
  `);
  const out = new Map<string, number[]>();
  for (const r of rows as unknown as any[]) {
    const arr = out.get(r.ca) ?? [];
    arr.push(Number(r.v));
    out.set(r.ca, arr);
  }
  return out;
}
