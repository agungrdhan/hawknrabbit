import {
  DexScreenerAdapter, HeliusAdapter, BirdeyeAdapter, GmgnAdapter, getEnv, pruneRawResponses,
  activeRefreshSet, enrichmentTargets, getActiveConfig, DEFAULT_ALERT_CONFIG, telegramEnabled,
  DEFAULT_ACCUMULATION_CONFIG, DEFAULT_QUALITY_CONFIG, DEFAULT_POSTDUMP_CONFIG,
} from '@scanner/core';
import { runDiscoveryOnce } from './jobs/discovery.js';
import { runEnrichmentOnce } from './jobs/enrichment.js';
import { runWalletIngestOnce } from './jobs/walletIngester.js';
import { runHolderSampleOnce } from './jobs/holderSampler.js';
import { runGmgnStatsOnce } from './jobs/gmgnStats.js';
import { runAthBackfillOnce } from './jobs/athBackfill.js';
import { runScoringOnce } from './jobs/scorer.js';
import { runAccumDetectionOnce } from './jobs/accumDetector.js';
import { runPostDumpDetectionOnce } from './jobs/postDumpDetector.js';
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
const ACCUM_INTERVAL_MS = 600_000;        // 10min, after scoring, before alerts
// ^ coupled to recentAccumTransitions()'s 30-minute freshness bound: raising this
//   interval past 30min would make every check look stale and silently stop all
//   accumulation alerts. Adjust both together (see queries/accumulation.ts).
const ALERTS_INTERVAL_MS = 120_000;       // 2min, after scoring
const PRUNE_INTERVAL_MS = 3_600_000;      // 1h
const ATH_BACKFILL_INTERVAL_MS = 3_600_000; // 1h — once-ever per token, ~20 calls/hr free-tier budget
// GMGN_STATS_INTERVAL_MS is config-driven (quality.gmgn.intervalMin) -- computed below
// once the active config is loaded, same pattern as HOLDER_SAMPLE_INTERVAL_MS.

// Entrypoint: `npm run orchestrator`
if (import.meta.url === `file://${process.argv[1]}`) {
  const env = getEnv();
  const cas = seedCas();
  if (cas.length === 0) console.warn('DISCOVERY_SEED_CAS not set — relying on feed discovery only');
  const { seedConfig } = await import('@scanner/core');
  await seedConfig(); // idempotent: guarantees v1 (inactive) and v2 (active) config rows exist (FK target for score_history)
  console.log('config v1..v5 ensured (v5 active)');
  console.log(telegramEnabled() ? 'telegram: enabled' : 'telegram: dormant (TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID unset — alerts stay in-app only)');
  const dex = new DexScreenerAdapter();
  const helius = new HeliusAdapter(env.heliusApiKey);
  const birdeye = new BirdeyeAdapter(env.birdeyeApiKey);
  console.log(birdeye.enabled ? 'birdeye: enabled' : 'birdeye: dormant (BIRDEYE_API_KEY unset — holder sampling off)');

  // ScoringConfig.accumulation is optional (v1/v2 rows predate it) -- fall back to the v3
  // defaults (DEFAULT_ACCUMULATION_CONFIG, fully non-optional/typed -- no cast needed) so the
  // sampler and detector tiers still work against an older active config.
  const accumCfg = (await getActiveConfig()).accumulation ?? DEFAULT_ACCUMULATION_CONFIG;
  const sampler = accumCfg.sampler;
  const HOLDER_SAMPLE_INTERVAL_MS = sampler.intervalMin * 60_000;

  // ScoringConfig.quality is optional (v1/v2/v3 rows predate it) -- fall back to the v4
  // defaults so the gmgn-stats tier still works against an older active config. Read once
  // at startup (same pattern as the accumulation sampler above) -- a config change mid-run
  // requires a restart to pick up new circuit/interval values.
  const qualityGmgnCfg = (await getActiveConfig()).quality?.gmgn ?? DEFAULT_QUALITY_CONFIG.gmgn;
  const GMGN_STATS_INTERVAL_MS = qualityGmgnCfg.intervalMin * 60_000;

  // ScoringConfig.postdump is optional (v1..v4 rows predate it) -- fall back to the v5
  // defaults so the post-dump detector tier still works against an older active config.
  // Read once at startup (same pattern as the accumulation sampler / gmgn config above).
  const postdumpCfg = (await getActiveConfig()).postdump ?? DEFAULT_POSTDUMP_CONFIG;
  const POSTDUMP_INTERVAL_MS = (postdumpCfg.detector.intervalMin ?? 10) * 60_000;
  const gmgn = new GmgnAdapter(undefined, undefined, {
    tripThreshold: qualityGmgnCfg.tripThreshold,
    cooldownMs: qualityGmgnCfg.cooldownMin * 60_000,
  });
  console.log('gmgn: enabled (unofficial API — circuit-breaker degrade on block)');

  let nextDiscovery: Date | null = null;
  let nextEnrichment: Date | null = null;
  let nextWalletIngest: Date | null = null;
  let nextHolderSample: Date | null = null;
  let nextGmgnStats: Date | null = null;
  let nextAthBackfill: Date | null = null;
  let nextScoring: Date | null = null;
  let nextAccum: Date | null = null;
  let nextPostDump: Date | null = null;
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
      if (birdeye.enabled && dueNow(nextHolderSample, now)) {
        const r = await runHolderSampleOnce(birdeye, sampler);
        console.log(new Date().toISOString(), 'holder-sample', r);
        nextHolderSample = computeNextRun(now, HOLDER_SAMPLE_INTERVAL_MS, now);
      }
      if (dueNow(nextScoring, now)) {
        const activeCas = await activeRefreshSet(150);
        const r = await runScoringOnce(activeCas);
        console.log(new Date().toISOString(), 'scoring', r);
        nextScoring = computeNextRun(now, SCORING_INTERVAL_MS, now);
      }
      if (dueNow(nextAccum, now)) {
        const r = await runAccumDetectionOnce(accumCfg);
        console.log(new Date().toISOString(), 'accum-detector', r);
        nextAccum = computeNextRun(now, ACCUM_INTERVAL_MS, now);
      }
      if (dueNow(nextPostDump, now)) {
        const pdCfg = (await getActiveConfig()).postdump ?? DEFAULT_POSTDUMP_CONFIG;
        const r = await runPostDumpDetectionOnce(pdCfg);
        console.log(new Date().toISOString(), 'post-dump', r);
        nextPostDump = computeNextRun(now, POSTDUMP_INTERVAL_MS, now);
      }
      if (dueNow(nextAlerts, now)) {
        const cfg = await getActiveConfig();
        const alertCfg = cfg.alerts ?? DEFAULT_ALERT_CONFIG;
        const r = await runAlertsOnce(alertCfg);
        console.log(new Date().toISOString(), 'alerts', r);
        nextAlerts = computeNextRun(now, ALERTS_INTERVAL_MS, now);
      }
      // I8: gmgn-stats moved after alerts (was ahead of scoring/alerts in the serialized
      // tick, delaying both every cycle it ran) -- now the lowest-priority tier, right
      // before prune.
      if (dueNow(nextGmgnStats, now)) {
        const r = await runGmgnStatsOnce(gmgn, {
          capPerCycle: qualityGmgnCfg.capPerCycle,
          paceMs: qualityGmgnCfg.paceMs,
        });
        console.log(new Date().toISOString(), 'gmgn-stats', r);
        nextGmgnStats = computeNextRun(now, GMGN_STATS_INTERVAL_MS, now);
      }
      if (birdeye.enabled && dueNow(nextAthBackfill, now)) {
        const pdCfg = (await getActiveConfig()).postdump ?? DEFAULT_POSTDUMP_CONFIG;
        const r = await runAthBackfillOnce(birdeye, {
          capPerCycle: 20, paceMs: 1_100, minLiquidityUsd: pdCfg.minLiquidityUsd,
        });
        console.log(new Date().toISOString(), 'ath-backfill', r);
        nextAthBackfill = computeNextRun(now, ATH_BACKFILL_INTERVAL_MS, now);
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
