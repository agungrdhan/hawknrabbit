import {
  BirdeyeAdapter, athBackfillTargets, applyAthBackfill, markAthBackfillAttempt, storeRaw,
} from '@scanner/core';

// pump.fun launched 2024; 2020-01-01 is a safely-before-everything floor for history_price.
const HISTORY_FROM_UNIX = 1_577_836_800;

export interface AthBackfillConfig { capPerCycle: number; paceMs: number; minLiquidityUsd: number }

/** Once-ever lifetime-ATH backfill: GREATEST-raise ath_mcap_observed from Birdeye daily
 *  history. Usable-but-empty responses stamp the attempt (never refetch); transport
 *  errors leave the token unstamped for the next cycle. */
export async function runAthBackfillOnce(
  birdeye: BirdeyeAdapter, cfg: AthBackfillConfig,
): Promise<{ backfilled: number; skipped: number; errors: number }> {
  if (!birdeye.enabled) return { backfilled: 0, skipped: 0, errors: 0 };
  let backfilled = 0, skipped = 0, errors = 0;
  let firstErrorReason: string | null = null;
  const targets = await athBackfillTargets(cfg.capPerCycle, cfg.minLiquidityUsd);
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i]!;
    if (i > 0 && cfg.paceMs > 0) await new Promise((res) => setTimeout(res, cfg.paceMs));
    try {
      if (t.mcap == null || t.priceUsd == null || t.priceUsd <= 0) { skipped++; continue; }
      const r = await birdeye.fetchPriceHistory(t.ca, HISTORY_FROM_UNIX);
      if (r.status !== 'ok') {
        errors++;
        if (!firstErrorReason) firstErrorReason = r.reason;
        continue; // unstamped -> retried next cycle
      }
      await storeRaw('birdeye', 'history_price', t.ca, r.data.raw);
      if (r.data.maxPrice == null) {
        await markAthBackfillAttempt(t.ca); // usable but empty: never refetch
        skipped++;
        continue;
      }
      const supply = t.mcap / t.priceUsd;
      await applyAthBackfill(t.ca, r.data.maxPrice * supply);
      backfilled++;
    } catch (e) {
      errors++;
      console.error(`ath backfill failed for ${t.ca}:`, (e as Error).message);
    }
  }
  if (errors > 0 && firstErrorReason) {
    console.warn(`ath-backfill: ${errors} errors this cycle (first: ${firstErrorReason})`);
  }
  return { backfilled, skipped, errors };
}

// Entrypoint: `npm run ath-backfill`
if (import.meta.url === `file://${process.argv[1]}`) {
  const { getEnv } = await import('@scanner/core');
  const env = getEnv();
  const adapter = new BirdeyeAdapter(env.birdeyeApiKey);
  if (!adapter.enabled) { console.error('Set BIRDEYE_API_KEY to run ath backfill'); process.exit(1); }
  const { closeDb } = await import('@scanner/core');
  runAthBackfillOnce(adapter, { capPerCycle: 20, paceMs: 1_100, minLiquidityUsd: 20_000 })
    .then(async (r) => { console.log('ath-backfill', r); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
