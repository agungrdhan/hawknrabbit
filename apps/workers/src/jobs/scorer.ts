import {
  getActiveConfig, scoringInput, insertScore, computeScore, getEnv, walletTokenAggregates,
  type GateStatus,
} from '@scanner/core';

export async function runScoringOnce(cas: string[]): Promise<{ scored: number; gatedZero: number; errors: number }> {
  let scored = 0, gatedZero = 0, errors = 0;
  const cfg = await getActiveConfig();
  const now = new Date();
  // Fetched once per run (not per-CA) -- a single grouped query over all `cas`,
  // empty-safe (walletTokenAggregates([]) returns an empty Map with no query).
  const walletAggs = await walletTokenAggregates(cas);
  for (const ca of cas) {
    try {
      const input = await scoringInput(ca);
      if (!input) continue; // nothing to score yet
      const gates = {
        lp: input.lp as GateStatus, mint: input.mint as GateStatus, freeze: input.freeze as GateStatus,
        honeypot: input.honeypot as GateStatus, supplyConcentration: input.supplyConcentration as GateStatus,
      };
      const gate = {
        gates,
        passed: input.safetyPassed ?? false,
        complete: Object.values(gates).every((g) => g !== 'unknown'),
        failReasons: input.failReasons,
        top10HolderPct: input.top10HolderPct,
      };
      const agg = walletAggs.get(ca) ?? null;
      const r = computeScore(
        { snapshot: { mcap: input.mcap, liquidityUsd: input.liquidityUsd, volume24h: input.volume24h },
          ageHours: input.ageHours, gate, narrativeScore: input.narrativeScore,
          walletAgg: agg ? { trackedHolders: agg.trackedHolders, netInflowSol24h: agg.netInflowSol24h } : null },
        cfg,
      );
      await insertScore(ca, now, r);
      scored++;
      if (r.hardFail || r.conviction === 0) gatedZero++;
    } catch (e) {
      errors++;
      console.error(`scoring failed for ${ca}:`, (e as Error).message);
    }
  }
  return { scored, gatedZero, errors };
}

function seedCas(): string[] {
  return (process.env.DISCOVERY_SEED_CAS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  getEnv();
  const { closeDb } = await import('@scanner/core');
  runScoringOnce(seedCas())
    .then(async (r) => { console.log('scoring', r); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
