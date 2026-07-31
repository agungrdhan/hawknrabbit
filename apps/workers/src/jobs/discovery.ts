import {
  DexScreenerAdapter, upsertToken, insertSnapshot, storeRaw, getEnv,
} from '@scanner/core';

/** Process a set of candidate CAs through DEX Screener into tokens + snapshots. */
export async function runDiscoveryOnce(
  cas: string[],
  adapter: DexScreenerAdapter,
): Promise<{ processed: number; errors: number }> {
  let processed = 0;
  let errors = 0;
  for (const ca of cas) {
    const r = await adapter.fetch(ca);
    if (r.status !== 'ok') { errors++; continue; }
    try {
      await storeRaw('dexscreener', 'tokens', ca, r.data.raw);
      await upsertToken(r.data.discovered);
      await insertSnapshot(r.data.metrics, 'dexscreener');
      processed++;
    } catch (e) {
      // One bad write must not sink the whole batch — count and continue.
      errors++;
      console.error(`discovery write failed for ${ca}:`, (e as Error).message);
    }
  }
  return { processed, errors };
}

function seedCas(): string[] {
  const raw = process.env.DISCOVERY_SEED_CAS ?? '';
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

// Entrypoint: `npm run discovery`
if (import.meta.url === `file://${process.argv[1]}`) {
  getEnv(); // validate DATABASE_URL early
  const cas = seedCas();
  if (cas.length === 0) {
    console.error('Set DISCOVERY_SEED_CAS=comma,separated,mints for M0 discovery');
    process.exit(1);
  }
  const { closeDb } = await import('@scanner/core');
  runDiscoveryOnce(cas, new DexScreenerAdapter())
    .then(async (r) => { console.log('discovery', r); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
