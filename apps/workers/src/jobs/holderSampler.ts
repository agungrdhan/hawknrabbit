import {
  BirdeyeAdapter, holderSamplerTargets, insertHolderSample, storeRaw, getEnv,
} from '@scanner/core';

export interface HolderSamplerConfig {
  capPerCycle: number;
  mcapMin: number;
  mcapMax: number;
}

/** Sample holder counts (via Birdeye token_overview) for a capped, banded, rotating set of tokens. */
export async function runHolderSampleOnce(
  birdeye: BirdeyeAdapter,
  cfg: HolderSamplerConfig,
): Promise<{ sampled: number; errors: number }> {
  if (!birdeye.enabled) return { sampled: 0, errors: 0 };

  let sampled = 0;
  let errors = 0;
  let firstErrorReason: string | null = null;

  const targets = await holderSamplerTargets(cfg.capPerCycle, cfg.mcapMin, cfg.mcapMax);

  for (let i = 0; i < targets.length; i++) {
    const ca = targets[i]!;
    // Birdeye free tier allows ~1 req/s — pace sequential calls or most of the
    // batch 429s (observed live: 13/15 errors unpaced).
    if (i > 0) await new Promise((res) => setTimeout(res, 1_100));
    try {
      const r = await birdeye.fetchTokenOverview(ca);
      if (r.status !== 'ok') {
        errors++;
        if (!firstErrorReason) firstErrorReason = r.reason;
        continue;
      }
      const { holders, raw } = r.data;
      if (holders == null) {
        // Overview came back but without a usable holder count -- nothing to
        // persist; still counts against the batch so a run of bad data shows up.
        errors++;
        continue;
      }
      await storeRaw('birdeye', 'token_overview', ca, raw);
      await insertHolderSample(ca, holders);
      sampled++;
    } catch (e) {
      errors++;
      console.error(`holder sample failed for ${ca}:`, (e as Error).message);
    }
  }

  if (errors > 0 && firstErrorReason) {
    console.warn(`holder-sample: ${errors} errors this cycle (first: ${firstErrorReason})`);
  }
  return { sampled, errors };
}

// Entrypoint: `npm run holder-sampler`
if (import.meta.url === `file://${process.argv[1]}`) {
  const env = getEnv();
  const adapter = new BirdeyeAdapter(env.birdeyeApiKey);
  if (!adapter.enabled) { console.error('Set BIRDEYE_API_KEY to run holder sampling'); process.exit(1); }
  const { closeDb } = await import('@scanner/core');
  runHolderSampleOnce(adapter, { capPerCycle: 15, mcapMin: 300_000, mcapMax: 5_000_000 })
    .then(async (r) => { console.log('holder-sampler', r); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
