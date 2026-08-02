import {
  GmgnAdapter, gmgnStatsTargets, markGmgnAttempts, insertWalletStats, storeRaw,
} from '@scanner/core';

export interface GmgnStatsConfig { capPerCycle: number; paceMs: number }

/** Fetch GMGN wallet-intel stats for a capped, attempt-rotated batch. Circuit-aware:
 * one stale result (cooldown open) abandons the rest of the batch — no doomed calls. */
export async function runGmgnStatsOnce(
  gmgn: GmgnAdapter, cfg: GmgnStatsConfig,
): Promise<{ fetched: number; stale: number; errors: number }> {
  let fetched = 0, staleN = 0, errors = 0;
  let firstErrorReason: string | null = null;
  const targets = await gmgnStatsTargets(cfg.capPerCycle);
  // Attempts stamped for the WHOLE batch up front: rotation must advance even for
  // tokens we end up skipping after a circuit trip, or they'd pin the head forever.
  await markGmgnAttempts(targets);

  for (let i = 0; i < targets.length; i++) {
    const ca = targets[i]!;
    if (i > 0 && cfg.paceMs > 0) await new Promise((res) => setTimeout(res, cfg.paceMs));
    try {
      const r = await gmgn.fetchTokenStats(ca);
      if (r.status === 'stale') { staleN += targets.length - i; break; } // circuit open
      if (r.status !== 'ok') {
        errors++;
        if (!firstErrorReason) firstErrorReason = r.reason;
        continue;
      }
      const { raw, ...stats } = r.data;
      await storeRaw('gmgn', 'token_stat', ca, raw);
      await insertWalletStats(ca, stats);
      fetched++;
    } catch (e) {
      errors++;
      console.error(`gmgn stats failed for ${ca}:`, (e as Error).message);
    }
  }
  if (errors > 0 && firstErrorReason) {
    console.warn(`gmgn-stats: ${errors} errors this cycle (first: ${firstErrorReason})`);
  }
  return { fetched, stale: staleN, errors };
}
