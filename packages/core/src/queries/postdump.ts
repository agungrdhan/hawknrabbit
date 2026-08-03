import { sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';

/**
 * Post-dump-entity detector targets: active-universe tokens (latest snapshot <48h) whose
 * latest snapshot liquidity clears `minLiquidityUsd` AND whose all-time-high mcap (full
 * retention, not windowed) clears `minAthMcap * 0.5` -- a cheap pre-filter so the detector
 * doesn't waste a full series-fetch + evaluatePostDump pass on tokens that could never have
 * dumped from a big enough peak or have no market left to re-enter. Same rotation semantic
 * as `accumulationTargets`: ordered least-recently-checked first (max(post_dump_checks.ts)
 * ASC NULLS FIRST) so a capped per-cycle batch rotates through the whole target set over
 * time; never-checked tokens sort first.
 */
export async function postDumpTargets(
  cap: number,
  minLiquidityUsd: number,
  minAthMcap: number,
): Promise<string[]> {
  const n = Math.max(1, Math.min(500, Math.floor(cap)));
  const rows = await getDb().execute(sql`
    SELECT t.ca FROM tokens t
    JOIN LATERAL (SELECT s.liquidity_usd FROM token_snapshots s WHERE s.token_ca = t.ca ORDER BY s.ts DESC LIMIT 1) sn ON true
    WHERE EXISTS (SELECT 1 FROM token_snapshots sx WHERE sx.token_ca = t.ca AND sx.ts > now() - interval '48 hours')
      AND sn.liquidity_usd > ${minLiquidityUsd}
      AND (SELECT max(s2.mcap) FROM token_snapshots s2 WHERE s2.token_ca = t.ca) > ${minAthMcap * 0.5}
    ORDER BY (SELECT max(p.ts) FROM post_dump_checks p WHERE p.token_ca = t.ca) ASC NULLS FIRST
    LIMIT ${n}
  `);
  return (rows as unknown as any[]).map((r) => r.ca as string);
}

export interface PostDumpSeriesData {
  hourlyPrices: number[];
  currentMcap: number | null;
  observedAthMcap: number | null;
  vol24Now: number | null;
  vol24Prev: number | null;
}

/**
 * Post-dump entity series for a single token: hourly avg-price buckets over the last
 * `totalHours` (oldest -> newest, empty buckets omitted), plus mcap/volume context.
 *
 * Bucketing mirrors `bucketed()` in `queries/series.ts`, including the
 * `.toISOString()::timestamptz` lesson: drizzle's postgres-js driver has an identity
 * (pass-through) serializer for timestamp/timestamptz, so a raw `Date` interpolated
 * directly into a `sql` template reaches postgres.js unserialized and postgres.js's
 * `str()` throws ("argument must be of type string ... Received an instance of Date").
 * Passing the pre-stringified ISO timestamp sidesteps that path entirely.
 *
 * `observedAthMcap` is a FULL-RETENTION scan (no time bound) -- the all-time-high mcap
 * can predate `totalHours`, and callers need the true ATH, not just the windowed one.
 */
export async function postDumpSeries(ca: string, totalHours: number): Promise<PostDumpSeriesData> {
  const bucketSec = 3600;
  const start = new Date(Date.now() - totalHours * 3600_000);
  const startIso = start.toISOString();
  const prevStartIso = new Date(Date.now() - 26 * 3600_000).toISOString();
  const prevEndIso = new Date(Date.now() - 22 * 3600_000).toISOString();

  const [priceRows, athRows, latestRows, prevVolRows] = await Promise.all([
    getDb().execute(sql`
      SELECT floor(extract(epoch FROM (x.ts - ${startIso}::timestamptz)) / ${bucketSec})::int AS b,
             avg(x.price_usd)::float AS v
      FROM token_snapshots x
      WHERE x.token_ca = ${ca} AND x.ts > ${startIso}::timestamptz AND x.price_usd IS NOT NULL
      GROUP BY b ORDER BY b
    `),
    getDb().execute(sql`
      SELECT max(mcap)::float AS ath FROM token_snapshots WHERE token_ca = ${ca}
    `),
    getDb().execute(sql`
      SELECT mcap::float AS mcap, volume_24h::float AS vol
      FROM token_snapshots
      WHERE token_ca = ${ca}
      ORDER BY ts DESC LIMIT 1
    `),
    getDb().execute(sql`
      SELECT volume_24h::float AS vol
      FROM token_snapshots
      WHERE token_ca = ${ca} AND ts >= ${prevStartIso}::timestamptz AND ts <= ${prevEndIso}::timestamptz
      ORDER BY ts DESC LIMIT 1
    `),
  ]);

  const hourlyPrices = (priceRows as unknown as any[]).map((r) => Number(r.v));

  const athVal = (athRows as unknown as any[])[0]?.ath;
  const observedAthMcap = athVal == null ? null : Number(athVal);

  const latest = (latestRows as unknown as any[])[0];
  const currentMcap = latest?.mcap == null ? null : Number(latest.mcap);
  const vol24Now = latest?.vol == null ? null : Number(latest.vol);

  const prevVal = (prevVolRows as unknown as any[])[0]?.vol;
  const vol24Prev = prevVal == null ? null : Number(prevVal);

  return { hourlyPrices, currentMcap, observedAthMcap, vol24Now, vol24Prev };
}
