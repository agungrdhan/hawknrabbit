import { sql } from 'drizzle-orm';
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
    })
    .onConflictDoUpdate({
      target: tokens.ca,
      // first-touch provenance: discoverySource is intentionally absent here
      set: { name: t.name, symbol: t.symbol, pairCreatedAt: t.pairCreatedAt },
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
    source,
  });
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

/** Ensure a bare token identity row exists (FK target) without overwriting existing data. */
export async function ensureTokenExists(ca: string): Promise<void> {
  await getDb().insert(tokens).values({ ca, discoverySource: 'unknown' }).onConflictDoNothing();
}

/** Delete raw_responses older than 48 hours (TTL enforcement). */
export async function pruneRawResponses(): Promise<void> {
  await getDb().execute(sql`DELETE FROM raw_responses WHERE ts < now() - interval '48 hours'`);
}
