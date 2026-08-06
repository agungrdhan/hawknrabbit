import { sql, inArray } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { tokens, tokenSnapshots, safetyChecks, rawResponses } from '../db/schema.js';
import type { DiscoveredToken, TokenMetrics } from '../types/domain.js';
import type { GateResult } from '../scoring/gates.js';

export async function upsertToken(t: DiscoveredToken, source = 'seed'): Promise<void> {
  const db = getDb();
  await db
    .insert(tokens)
    .values({
      ca: t.ca,
      name: t.name,
      symbol: t.symbol,
      pairCreatedAt: t.pairCreatedAt,
      discoverySource: source,
      imageUrl: t.imageUrl ?? null,
    })
    .onConflictDoUpdate({
      target: tokens.ca,
      // first-touch provenance: discoverySource is intentionally absent here.
      // imageUrl only included when non-null so a stale/missing image never wipes an existing one.
      set: {
        name: t.name,
        symbol: t.symbol,
        pairCreatedAt: t.pairCreatedAt,
        ...(t.imageUrl != null ? { imageUrl: t.imageUrl } : {}),
      },
    });
}

export async function insertSnapshot(m: TokenMetrics, source: string): Promise<void> {
  await getDb().insert(tokenSnapshots).values({
    tokenCa: m.ca,
    ts: m.fetchedAt,
    priceUsd: m.priceUsd,
    mcap: m.mcap,
    liquidityUsd: m.liquidityUsd,
    volume24h: m.volume24h,
    holderCount: null,
    txns24h: m.txns24h ?? null,
    buys24h: m.buys24h ?? null,
    sells24h: m.sells24h ?? null,
    source,
  });
  // Monotonic high-water mcap (migration 0011) -- maintained here, on every non-null-mcap
  // snapshot, so it survives the 14d snapshot-retention sweep. Raw max(token_snapshots.mcap)
  // decays as old rows age out; this column never goes down.
  if (m.mcap != null) {
    await getDb().execute(sql`
      UPDATE tokens SET ath_mcap_observed = GREATEST(COALESCE(ath_mcap_observed, 0), ${m.mcap})
      WHERE ca = ${m.ca}
    `);
  }
  // I1 fill-in: setWatchlist only captures a baseline from a snapshot <15min old at star
  // time; a star against a stale/missing snapshot leaves watch_price_usd null. This is the
  // seam that fills it in — the FIRST fresh price after starring becomes the baseline (IS
  // NULL guard means it never overwrites a baseline that already landed). Starring promotes
  // a token to the refresh head (activeRefreshSet), so this lands within ~90s of starring.
  if (m.priceUsd != null) {
    await getDb().execute(sql`
      UPDATE tokens SET watch_price_usd = ${m.priceUsd}
      WHERE ca = ${m.ca} AND watchlist = true AND watch_price_usd IS NULL
    `);
  }
}

export async function insertSafety(ca: string, gate: GateResult, ts: Date): Promise<void> {
  await getDb().insert(safetyChecks).values({
    tokenCa: ca,
    ts,
    lpLockedOrBurned: gate.gates.lp,
    mintRevoked: gate.gates.mint,
    freezeRevoked: gate.gates.freeze,
    honeypot: gate.gates.honeypot,
    supplyConcentration: gate.gates.supplyConcentration,
    top10HolderPct: gate.top10HolderPct,
    passed: gate.passed,
    failReasons: gate.failReasons,
  });
}

export async function storeRaw(
  source: string,
  endpoint: string,
  tokenCa: string | null,
  body: unknown,
): Promise<void> {
  await getDb().insert(rawResponses).values({
    source,
    endpoint,
    tokenCa,
    ts: new Date(),
    body: body as object,
  });
}

/**
 * Stamp a refresh *attempt* for each CA, successful or not. activeRefreshSet rotates
 * on this stamp; without it, tokens delisted from DEX Screener (no pairs -> no new
 * snapshot) stay maximally stale and permanently occupy the capped refresh head.
 */
export async function markRefreshAttempts(cas: string[], at: Date = new Date()): Promise<void> {
  if (cas.length === 0) return;
  await getDb().update(tokens).set({ lastRefreshAt: at }).where(inArray(tokens.ca, cas));
}

/** Ensure a bare token identity row exists (FK target) without overwriting existing data. */
export async function ensureTokenExists(ca: string): Promise<void> {
  await getDb().insert(tokens).values({ ca, discoverySource: 'unknown' }).onConflictDoNothing();
}

/**
 * Retention sweep (hourly tier): raw 48h; snapshots+scores 14d; wallet events 30d;
 * acked alerts 30d; unacked alerts 90d (stale unread alerts stop being useful
 * eventually too -- they just clutter the unread badge/list forever otherwise);
 * holder samples 30d; accumulation checks 14d; wallet stats 14d; post-dump checks 14d.
 */
export async function pruneOldRows(): Promise<void> {
  const db = getDb();
  await db.execute(sql`DELETE FROM raw_responses WHERE ts < now() - interval '48 hours'`);
  await db.execute(sql`DELETE FROM token_snapshots WHERE ts < now() - interval '14 days'`);
  await db.execute(sql`DELETE FROM score_history WHERE ts < now() - interval '14 days'`);
  await db.execute(sql`DELETE FROM wallet_events WHERE ts < now() - interval '30 days'`);
  await db.execute(sql`DELETE FROM alerts WHERE acknowledged = true AND ts < now() - interval '30 days'`);
  await db.execute(sql`DELETE FROM alerts WHERE acknowledged = false AND ts < now() - interval '90 days'`);
  await db.execute(sql`DELETE FROM holder_samples WHERE ts < now() - interval '30 days'`);
  await db.execute(sql`DELETE FROM accumulation_checks WHERE ts < now() - interval '14 days'`);
  await db.execute(sql`DELETE FROM wallet_stats WHERE ts < now() - interval '14 days'`);
  await db.execute(sql`DELETE FROM post_dump_checks WHERE ts < now() - interval '14 days'`);
}

/** Delete raw_responses older than 48 hours (TTL enforcement). Kept for orchestrator call-site compat. */
export async function pruneRawResponses(): Promise<void> {
  await pruneOldRows();
}
