import {
  GmgnAdapter, gmgnStatsTargets, markGmgnAttempts, insertWalletStats, storeRaw,
} from '@scanner/core';

export interface GmgnStatsConfig { capPerCycle: number; paceMs: number }

const SEVEN_STATS_KEYS = [
  'topHoldersPct', 'bundlerPct', 'phishingPct', 'insidersPct', 'holders', 'freshWallets', 'bundledWallets',
] as const;

/** True when every one of the seven parsed stats is null — the signature of a wrong
 * field-mapping (GMGN changed shape, or the adapter is pointed at the wrong endpoint)
 * rather than a token that genuinely has no data. Writing these rows would silently
 * pollute wallet_stats with all-null noise (see I3). */
function isAllNull(stats: Record<string, unknown>): boolean {
  return SEVEN_STATS_KEYS.every((k) => stats[k] == null);
}

/** Fetch GMGN wallet-intel stats for a capped, attempt-rotated batch. Circuit-aware:
 * one stale result (cooldown open) abandons the rest of the batch — no doomed calls. */
export async function runGmgnStatsOnce(
  gmgn: GmgnAdapter, cfg: GmgnStatsConfig,
): Promise<{ fetched: number; stale: number; errors: number; allNull: number }> {
  let fetched = 0, staleN = 0, errors = 0, allNull = 0;
  let firstErrorReason: string | null = null;
  const targets = await gmgnStatsTargets(cfg.capPerCycle);
  // Attempts stamped for the WHOLE batch up front: rotation must advance even for
  // tokens we end up skipping after a circuit trip, or they'd pin the head forever.
  try {
    await markGmgnAttempts(targets);
  } catch (e) {
    // An unstamped batch would keep re-selecting the same head every cycle instead of
    // rotating — better to abandon this cycle entirely than proceed on a batch whose
    // rotation bookkeeping never happened.
    console.error('gmgn-stats: markGmgnAttempts failed, abandoning batch:', (e as Error).message);
    return { fetched: 0, stale: 0, errors: targets.length, allNull: 0 };
  }

  for (let i = 0; i < targets.length; i++) {
    const ca = targets[i]!;
    if (i > 0 && cfg.paceMs > 0) await new Promise((res) => setTimeout(res, cfg.paceMs));
    try {
      const r = await gmgn.fetchTokenStats(ca);
      if (r.status === 'stale') {
        staleN += targets.length - i;
        console.warn('gmgn-stats: batch abandoned — circuit open (cooldown)');
        break; // circuit open
      }
      if (r.status !== 'ok') {
        errors++;
        if (!firstErrorReason) firstErrorReason = r.reason;
        continue;
      }
      const { raw, ...stats } = r.data;
      await storeRaw('gmgn', 'token_stat', ca, raw);
      if (isAllNull(stats)) {
        // Still store the raw response (above) for later diagnosis, but skip the
        // wallet_stats write — an all-null row would look like "no gmgn data yet" to
        // the quality engine instead of surfacing the mapping failure it actually is.
        allNull++;
        continue;
      }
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
  if (allNull > 0) {
    console.warn(`gmgn-stats: ${allNull} responses parsed to all-null stats — field mapping likely wrong (see adapters/gmgn.ts)`);
  }
  return { fetched, stale: staleN, errors, allNull };
}
