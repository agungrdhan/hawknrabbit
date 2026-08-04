import {
  postDumpTargets, postDumpSeries, tokenDetail, insertPostDumpCheck, evaluatePostDump, getEnv,
  type PostDumpConfig,
} from '@scanner/core';

/**
 * One post-dump-entity-detector tick: pre-filtered targets (see `postDumpTargets`), each
 * built into a fully-windowed series + latest dashboard detail and run through the pure
 * `evaluatePostDump`, with the result persisted. Per-CA try/catch so one bad series/detail
 * lookup (or a transient DB error) doesn't take down the rest of the batch. `tokenDetail` is
 * reused as-is for wsLatest/birdeyeHolders/liquidityUsd rather than a bespoke query -- same
 * shape the dashboard detail page already relies on.
 */
export async function runPostDumpDetectionOnce(
  cfg: PostDumpConfig,
): Promise<{ checked: number; passed: number; errors: number }> {
  let checked = 0;
  let passed = 0;
  let errors = 0;

  // Promoted minor (whole-branch fix wave): a targets-query abort must not take down the
  // whole tick -- alerts and other tiers run after this one, so let it degrade to a no-op
  // cycle instead of throwing out of the tick.
  let targets: string[];
  try {
    targets = await postDumpTargets(cfg.detector.capPerCycle, cfg.minLiquidityUsd, cfg.minAthMcap);
  } catch (e) {
    console.error('post-dump targets query failed:', (e as Error).message);
    return { checked: 0, passed: 0, errors: 1 };
  }

  for (const ca of targets) {
    try {
      const [series, detail] = await Promise.all([
        postDumpSeries(ca, cfg.maLongH + cfg.windowH),
        tokenDetail(ca),
      ]);
      if (!detail) continue;
      const r = evaluatePostDump(
        { series, latest: detail.wsLatest, birdeyeHolders: detail.birdeyeHolders, liquidityUsd: detail.liquidityUsd },
        cfg,
      );
      await insertPostDumpCheck(ca, r, cfg.windowH);
      checked++;
      if (r.verdict === 'pass') passed++;
    } catch (e) {
      errors++;
      console.error(`post-dump check failed for ${ca}:`, (e as Error).message);
    }
  }

  return { checked, passed, errors };
}

// Entrypoint: `npm run postdump-detector`
if (import.meta.url === `file://${process.argv[1]}`) {
  getEnv();
  const { closeDb, getActiveConfig, DEFAULT_POSTDUMP_CONFIG } = await import('@scanner/core');
  const cfg = (await getActiveConfig()).postdump ?? DEFAULT_POSTDUMP_CONFIG;
  runPostDumpDetectionOnce(cfg)
    .then(async (r) => { console.log('postdump-detector', r); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
