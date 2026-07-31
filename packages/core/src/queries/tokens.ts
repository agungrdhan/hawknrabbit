import { sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';

export interface SafetyRow {
  ca: string;
  symbol: string;
  passed: boolean;
  failReasons: string[];
  top10HolderPct: number | null;
  ts: Date;
}

/**
 * Latest safety check per token, joined to token identity.
 * Uses DISTINCT ON to take the most recent row per token_ca.
 */
export async function latestSafetyByToken(): Promise<SafetyRow[]> {
  const rows = await getDb().execute(sql`
    SELECT DISTINCT ON (s.token_ca)
      s.token_ca AS ca,
      t.symbol   AS symbol,
      s.passed   AS passed,
      s.fail_reasons AS fail_reasons,
      s.top10_holder_pct AS top10_holder_pct,
      s.ts AS ts
    FROM safety_checks s
    JOIN tokens t ON t.ca = s.token_ca
    ORDER BY s.token_ca, s.ts DESC
  `);
  return (rows as unknown as any[]).map((r) => ({
    ca: r.ca,
    symbol: r.symbol,
    passed: r.passed,
    failReasons: r.fail_reasons ?? [],
    top10HolderPct: r.top10_holder_pct,
    ts: new Date(r.ts),
  }));
}

export async function failedSafetyList(): Promise<SafetyRow[]> {
  return (await latestSafetyByToken()).filter((r) => !r.passed);
}

export async function passedSafetyList(): Promise<SafetyRow[]> {
  return (await latestSafetyByToken()).filter((r) => r.passed);
}
