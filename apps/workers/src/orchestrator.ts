import {
  DexScreenerAdapter, HeliusAdapter, getEnv, pruneRawResponses, activeRefreshSet,
  enrichmentTargets, getActiveConfig, type AlertConfig,
} from '@scanner/core';
import { runDiscoveryOnce } from './jobs/discovery.js';
import { runEnrichmentOnce } from './jobs/enrichment.js';
import { runWalletIngestOnce } from './jobs/walletIngester.js';
import { runScoringOnce } from './jobs/scorer.js';
import { runAlertsOnce } from './jobs/alerter.js';

export function computeNextRun(_lastRun: Date | null, intervalMs: number, now: Date): Date {
  return new Date(now.getTime() + intervalMs);
}

export function dueNow(nextRun: Date | null, now: Date): boolean {
  if (nextRun === null) return true;
  return now.getTime() >= nextRun.getTime();
}

function seedCas(): string[] {
  return (process.env.DISCOVERY_SEED_CAS ?? '')
    .split(',').map((s) => s.trim()).filter(Boolean);
}

const DISCOVERY_INTERVAL_MS = 90_000;     // 90s
const ENRICHMENT_INTERVAL_MS = 600_000;   // 10min
const WALLET_INGEST_INTERVAL_MS = 90_000; // 90s
const SCORING_INTERVAL_MS = 120_000;      // 2min, after enrichment
const ALERTS_INTERVAL_MS = 120_000;       // 2min, after scoring
const PRUNE_INTERVAL_MS = 3_600_000;      // 1h

// Task 6 formalizes `alerts` on ScoringConfig; until then, read it
// defensively off the active config (v1 rows won't have it) and fall back.
const FALLBACK_ALERT_CONFIG: AlertConfig = {
  convergenceWallets: 3, convergenceWindowH: 6, momentumDelta: 20, momentumWindowH: 6,
};

// Entrypoint: `npm run orchestrator`
if (import.meta.url === `file://${process.argv[1]}`) {
  const env = getEnv();
  const cas = seedCas();
  if (cas.length === 0) console.warn('DISCOVERY_SEED_CAS not set — relying on feed discovery only');
  const { seedConfig } = await import('@scanner/core');
  await seedConfig(); // idempotent: guarantees the active v1 config row exists (FK target for score_history)
  console.log('config v1 ensured');
  const dex = new DexScreenerAdapter();
  const helius = new HeliusAdapter(env.heliusApiKey);

  let nextDiscovery: Date | null = null;
  let nextEnrichment: Date | null = null;
  let nextWalletIngest: Date | null = null;
  let nextScoring: Date | null = null;
  let nextAlerts: Date | null = null;
  let nextPrune: Date | null = null;

  console.log(`orchestrator started; ${cas.length} seed CAs`);
  // Simple interval loop. Under PM2 in prod this becomes the single long-lived process.
  let running = false;
  setInterval(() => {
    if (running) return; // jobs can outlast a 5s tick — never overlap runs
    running = true;
    void tick().finally(() => { running = false; });
  }, 5_000);

  async function tick(): Promise<void> {
    const now = new Date();
    try {
      if (dueNow(nextDiscovery, now)) {
        const r = await runDiscoveryOnce({ seedCas: cas, dex, helius });
        console.log(new Date().toISOString(), 'discovery', r);
        nextDiscovery = computeNextRun(now, DISCOVERY_INTERVAL_MS, now);
      }
      if (helius.enabled && dueNow(nextEnrichment, now)) {
        const targets = await enrichmentTargets(40);
        const r = await runEnrichmentOnce(targets, helius);
        console.log(new Date().toISOString(), 'enrichment', r);
        nextEnrichment = computeNextRun(now, ENRICHMENT_INTERVAL_MS, now);
      }
      if (helius.enabled && dueNow(nextWalletIngest, now)) {
        const r = await runWalletIngestOnce(helius);
        console.log(new Date().toISOString(), 'wallet-ingest', r);
        nextWalletIngest = computeNextRun(now, WALLET_INGEST_INTERVAL_MS, now);
      }
      if (dueNow(nextScoring, now)) {
        const activeCas = await activeRefreshSet(150);
        const r = await runScoringOnce(activeCas);
        console.log(new Date().toISOString(), 'scoring', r);
        nextScoring = computeNextRun(now, SCORING_INTERVAL_MS, now);
      }
      if (dueNow(nextAlerts, now)) {
        const cfg = await getActiveConfig();
        const alertCfg = (cfg as { alerts?: AlertConfig }).alerts ?? FALLBACK_ALERT_CONFIG;
        const r = await runAlertsOnce(alertCfg);
        console.log(new Date().toISOString(), 'alerts', r);
        nextAlerts = computeNextRun(now, ALERTS_INTERVAL_MS, now);
      }
      if (dueNow(nextPrune, now)) {
        await pruneRawResponses();
        nextPrune = computeNextRun(now, PRUNE_INTERVAL_MS, now);
      }
    } catch (e) {
      console.error('tick error', (e as Error).message);
    }
  }
}
