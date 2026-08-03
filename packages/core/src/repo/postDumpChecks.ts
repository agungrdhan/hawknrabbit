import { sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { postDumpChecks } from '../db/schema.js';
import type { PostDumpResult } from '../scoring/postdump.js';

export async function insertPostDumpCheck(
  ca: string,
  r: PostDumpResult,
  windowH: number,
): Promise<void> {
  await getDb().insert(postDumpChecks).values({
    tokenCa: ca,
    status: r.verdict,
    criteria: r.criteria as object,
    athRef: r.athRef as object | null,
    windowH,
  });
}

/**
 * Latest post_dump_checks row for a CA (latest = ORDER BY ts DESC, id DESC LIMIT 1 --
 * the M3.5 tiebreak lesson: two rows can land on the same `ts` under defaultNow(), and
 * `id` is the only reliable insertion-order tiebreak).
 */
export async function latestPostDumpCheck(
  ca: string,
): Promise<{ status: string; criteria: unknown; athRef: unknown; windowH: number; ts: Date } | null> {
  const rows = await getDb().execute(sql`
    SELECT status, criteria, ath_ref AS "athRef", window_h AS "windowH", ts
    FROM post_dump_checks
    WHERE token_ca = ${ca}
    ORDER BY ts DESC, id DESC
    LIMIT 1
  `);
  const r = (rows as unknown as any[])[0];
  if (!r) return null;
  return {
    status: r.status as string,
    criteria: r.criteria,
    athRef: (r.athRef as unknown) ?? null,
    windowH: Number(r.windowH),
    ts: new Date(r.ts),
  };
}
