import {
  DexScreenerAdapter, HeliusAdapter, upsertToken, insertSnapshot, storeRaw, getEnv,
  activeRefreshSet, filterUnknownCas, markRefreshAttempts,
} from '@scanner/core';

const FEED_INTAKE_CAP_PER_SOURCE = 15;
const PUMPFUN_INTAKE_CAP = 5;
const BATCH_CHUNK = 30;
const REFRESH_CAP = 150;

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export async function runDiscoveryOnce(opts: {
  seedCas: string[];
  dex: DexScreenerAdapter;
  helius: HeliusAdapter;
}): Promise<{ intakeNew: number; refreshed: number; errors: number }> {
  const { seedCas, dex, helius } = opts;
  let intakeNew = 0, refreshed = 0, errors = 0;

  // ---- intake: gather candidate CAs with per-source provenance ----
  const candidates: { ca: string; source: string }[] = seedCas.map((ca) => ({ ca, source: 'seed' }));

  const [profiles, boosts] = await Promise.all([dex.fetchFeed('profiles'), dex.fetchFeed('boosts')]);
  const feedCas: { ca: string; source: string }[] = [];
  if (profiles.status === 'ok') {
    await storeRaw('dexscreener', 'token-profiles', null, profiles.data.raw);
    feedCas.push(...profiles.data.cas.slice(0, FEED_INTAKE_CAP_PER_SOURCE).map((ca) => ({ ca, source: 'profile' })));
  } else errors++;
  if (boosts.status === 'ok') {
    await storeRaw('dexscreener', 'token-boosts', null, boosts.data.raw);
    feedCas.push(...boosts.data.cas.slice(0, FEED_INTAKE_CAP_PER_SOURCE).map((ca) => ({ ca, source: 'boost' })));
  } else errors++;
  candidates.push(...feedCas);

  if (helius.enabled) {
    const pump = await helius.fetchPumpFunLaunches();
    if (pump.status === 'ok') {
      await storeRaw('helius', 'pumpfun-creates', null, pump.data.raw);
      candidates.push(...pump.data.mints.slice(0, PUMPFUN_INTAKE_CAP).map((ca) => ({ ca, source: 'pumpfun' })));
    } else errors++;
  }

  // dedupe (first source wins) and drop already-known tokens
  const bySource = new Map<string, string>();
  for (const c of candidates) if (!bySource.has(c.ca)) bySource.set(c.ca, c.source);
  const unknown = await filterUnknownCas([...bySource.keys()]);

  let firstIntakeError: string | null = null;
  for (const ca of unknown) {
    const r = await dex.fetch(ca);
    if (r.status !== 'ok') { errors++; firstIntakeError ??= r.reason; continue; }
    try {
      await storeRaw('dexscreener', 'tokens', ca, r.data.raw);
      await upsertToken(r.data.discovered, bySource.get(ca) ?? 'seed');
      await insertSnapshot(r.data.metrics, 'dexscreener');
      intakeNew++;
    } catch (e) {
      errors++;
      console.error(`discovery intake failed for ${ca}:`, (e as Error).message);
    }
  }

  // ---- refresh: known active set, batched ----
  const justTaken = new Set(unknown);
  const active = (await activeRefreshSet(REFRESH_CAP)).filter((ca) => !justTaken.has(ca));
  // stamped before fetching: an attempt rotates the CA to the back of the refresh
  // queue whether or not DEX Screener still lists it (dead tokens must not clog the head)
  await markRefreshAttempts(active);
  let firstBatchError: string | null = null;
  for (const group of chunk(active, BATCH_CHUNK)) {
    const r = await dex.fetchBatch(group);
    if (r.status !== 'ok') {
      errors++;
      firstBatchError ??= r.reason;
      continue;
    }
    try {
      // batch bodies are fat and re-fetchable; not stored to raw_responses (feed + single-CA raws still are)
      for (const [, { discovered, metrics }] of r.data.map) {
        await upsertToken(discovered); // source default irrelevant: row exists, conflict path never touches it
        await insertSnapshot(metrics, 'dexscreener');
        refreshed++;
      }
    } catch (e) {
      errors++;
      console.error('discovery refresh batch failed:', (e as Error).message);
    }
  }

  // one line per cycle, not per CA/chunk: enough to diagnose a systemic failure without log spam
  if (firstIntakeError) console.error('discovery intake first error:', firstIntakeError);
  if (firstBatchError) console.error('discovery refresh first error:', firstBatchError);

  return { intakeNew, refreshed, errors };
}

function seedCas(): string[] {
  return (process.env.DISCOVERY_SEED_CAS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  getEnv();
  const { closeDb } = await import('@scanner/core');
  runDiscoveryOnce({ seedCas: seedCas(), dex: new DexScreenerAdapter(), helius: new HeliusAdapter(getEnv().heliusApiKey) })
    .then(async (r) => { console.log('discovery', r); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
