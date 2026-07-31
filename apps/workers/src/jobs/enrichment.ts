import {
  HeliusAdapter, evaluateGates, DEFAULT_GATE_CONFIG,
  insertSafety, storeRaw, getEnv, ensureTokenExists,
} from '@scanner/core';

/** Run Helius security + hard gates for a set of CAs, writing safety_checks. */
export async function runEnrichmentOnce(
  cas: string[],
  adapter: HeliusAdapter,
): Promise<{ processed: number; gatedFail: number; errors: number }> {
  let processed = 0;
  let gatedFail = 0;
  let errors = 0;
  for (const ca of cas) {
    const r = await adapter.fetch(ca);
    if (r.status !== 'ok') {
      if (r.status === 'error') errors++;
      continue;
    }
    try {
      await storeRaw('helius', 'getAsset+largest', ca, r.data.raw);
      await ensureTokenExists(ca);
      const gate = evaluateGates(r.data.security, DEFAULT_GATE_CONFIG);
      await insertSafety(ca, gate, r.fetchedAt);
      processed++;
      if (!gate.passed) gatedFail++;
    } catch (e) {
      // One bad write must not sink the whole batch — count and continue.
      errors++;
      console.error(`enrichment write failed for ${ca}:`, (e as Error).message);
    }
  }
  return { processed, gatedFail, errors };
}

function seedCas(): string[] {
  const raw = process.env.DISCOVERY_SEED_CAS ?? '';
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

// Entrypoint: `npm run enrichment`
if (import.meta.url === `file://${process.argv[1]}`) {
  const env = getEnv();
  const adapter = new HeliusAdapter(env.heliusApiKey);
  if (!adapter.enabled) { console.error('Set HELIUS_API_KEY to run enrichment'); process.exit(1); }
  const { closeDb } = await import('@scanner/core');
  runEnrichmentOnce(seedCas(), adapter)
    .then(async (r) => { console.log('enrichment', r); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
