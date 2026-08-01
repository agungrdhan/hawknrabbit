import { inArray, sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { holderSamples, accumulationChecks } from '../db/schema.js';
import type { AccumulationResult } from '../scoring/accumulation.js';

export async function insertHolderSample(ca: string, holders: number): Promise<void> {
  await getDb().insert(holderSamples).values({ tokenCa: ca, holders });
}

export async function insertAccumulationCheck(
  ca: string,
  r: AccumulationResult,
  windowH: number,
): Promise<void> {
  await getDb().insert(accumulationChecks).values({
    tokenCa: ca,
    status: r.status,
    conditions: r.conditions as object,
    redFlags: r.redFlags,
    windowH,
  });
}

/** Most recent holder_samples timestamp per CA (for sampler least-recently-sampled rotation). */
export async function latestHolderSampleAges(cas: string[]): Promise<Map<string, Date>> {
  if (cas.length === 0) return new Map();
  const rows = await getDb()
    .select({
      tokenCa: holderSamples.tokenCa,
      latest: sql<Date>`max(${holderSamples.ts})`.as('latest'),
    })
    .from(holderSamples)
    .where(inArray(holderSamples.tokenCa, cas))
    .groupBy(holderSamples.tokenCa);

  const out = new Map<string, Date>();
  for (const row of rows) {
    out.set(row.tokenCa, new Date(row.latest));
  }
  return out;
}
