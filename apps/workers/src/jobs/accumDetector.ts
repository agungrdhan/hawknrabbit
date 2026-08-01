import {
  accumulationTargets, accumulationSeries, insertAccumulationCheck, detectAccumulation, getEnv,
  type AccumulationConfig,
} from '@scanner/core';

/**
 * One accumulation-detector tick: banded-active-universe-plus-watchlist targets (see
 * `accumulationTargets`), each built into a fully-windowed series and run through the pure
 * `detectAccumulation`, with the result persisted. Per-CA try/catch so one bad series (or a
 * transient DB error) doesn't take down the rest of the batch. `flagged` counts only the two
 * alert-eligible statuses ('accumulation' | 'high_confidence') -- 'watch' and 'none' still count
 * toward `checked` but not `flagged`.
 */
export async function runAccumDetectionOnce(
  cfg: AccumulationConfig,
): Promise<{ checked: number; flagged: number; errors: number }> {
  let checked = 0;
  let flagged = 0;
  let errors = 0;

  const targets = await accumulationTargets(60, cfg.sampler.mcapMin, cfg.sampler.mcapMax);

  for (const ca of targets) {
    try {
      const series = await accumulationSeries(ca, cfg.windowH);
      const result = detectAccumulation(series, cfg);
      await insertAccumulationCheck(ca, result, cfg.windowH);
      checked++;
      if (result.status === 'accumulation' || result.status === 'high_confidence') flagged++;
    } catch (e) {
      errors++;
      console.error(`accum detection failed for ${ca}:`, (e as Error).message);
    }
  }

  return { checked, flagged, errors };
}

// Entrypoint: `npm run accum-detector`
if (import.meta.url === `file://${process.argv[1]}`) {
  getEnv();
  const { closeDb, getActiveConfig, DEFAULT_ACCUMULATION_CONFIG } = await import('@scanner/core');
  const cfg = (await getActiveConfig()).accumulation ?? DEFAULT_ACCUMULATION_CONFIG;
  runAccumDetectionOnce(cfg)
    .then(async (r) => { console.log('accum-detector', r); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
