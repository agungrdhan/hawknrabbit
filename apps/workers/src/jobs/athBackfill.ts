import {
  BirdeyeAdapter, athBackfillTargets, applyAthBackfill, markAthBackfillAttempt, storeRaw,
  DEFAULT_POSTDUMP_CONFIG,
} from '@scanner/core';

// pump.fun launched 2024; 2020-01-01 is a safely-before-everything floor for history_price,
// used only as a clamp -- see fromUnix derivation below (I5).
const HISTORY_FROM_UNIX = 1_577_836_800;

export interface AthBackfillConfig { capPerCycle: number; paceMs: number; minLiquidityUsd: number }

/** Once-ever lifetime-ATH backfill: GREATEST-raise ath_mcap_observed from Birdeye daily
 *  history. Usable-but-empty responses stamp the attempt (never refetch); permanent (4xx,
 *  non-429) HTTP errors are also stamped since a retry can never succeed (I2); 429/5xx/
 *  network errors leave the token unstamped for the next cycle. */
export async function runAthBackfillOnce(
  birdeye: BirdeyeAdapter, cfg: AthBackfillConfig,
): Promise<{ backfilled: number; skipped: number; noHistory: number; errors: number }> {
  if (!birdeye.enabled) return { backfilled: 0, skipped: 0, noHistory: 0, errors: 0 };
  let backfilled = 0, skipped = 0, noHistory = 0, errors = 0;
  let firstErrorReason: string | null = null;
  const targets = await athBackfillTargets(cfg.capPerCycle, cfg.minLiquidityUsd);
  for (let i = 0; i < targets.length; i++) {
    const t = targets[i]!;
    if (i > 0 && cfg.paceMs > 0) await new Promise((res) => setTimeout(res, cfg.paceMs));
    try {
      if (t.mcap == null || t.priceUsd == null || t.priceUsd <= 0) {
        // No-supply targets (e.g. wrapped SOL: mcap NULL, live #1 by liquidity) can never
        // yield a derivation from this data path. Stamp so they stop re-squatting the
        // liquidity-DESC head every cycle forever (I2) -- tradeoff: if the token later
        // gains price data it stays unbackfilled; acceptable, these are wrapped/anomalous
        // assets.
        await markAthBackfillAttempt(t.ca);
        skipped++;
        continue;
      }
      // Birdeye caps history_price at ~1000 points/call. A fixed 2020 floor returns the
      // OLDEST window for tokens older than ~1000 days (possibly all pre-launch, missing
      // the token's actual ATH entirely). Derive a per-token floor from the token's own
      // age instead, with a 7-day buffer before pair creation / first-seen for clock skew
      // and pre-pair trading (I5).
      const fromUnix = Math.max(
        HISTORY_FROM_UNIX,
        Math.floor((t.pairCreatedAt ?? t.firstSeenAt).getTime() / 1000) - 7 * 86_400,
      );
      const r = await birdeye.fetchPriceHistory(t.ca, fromUnix);
      if (r.status !== 'ok') {
        errors++;
        if (!firstErrorReason) firstErrorReason = r.reason;
        // Non-retryable HTTP 4xx (other than 429 rate-limit) is a permanent rejection --
        // retrying it every cycle forever can never succeed. Stamp it so it drops out of
        // the target set; still counted as an error for visibility. 429/5xx/network stay
        // unstamped so a transient failure gets retried next cycle.
        if (/HTTP 4\d\d/.test(r.reason) && !/HTTP 429/.test(r.reason)) {
          await markAthBackfillAttempt(t.ca);
        }
        continue;
      }
      await storeRaw('birdeye', 'history_price', t.ca, r.data.raw);
      if (r.data.maxPrice == null) {
        await markAthBackfillAttempt(t.ca); // usable but empty: never refetch
        noHistory++;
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
  return { backfilled, skipped, noHistory, errors };
}

// Entrypoint: `npm run ath-backfill`
if (import.meta.url === `file://${process.argv[1]}`) {
  const { getEnv } = await import('@scanner/core');
  const env = getEnv();
  const adapter = new BirdeyeAdapter(env.birdeyeApiKey);
  if (!adapter.enabled) { console.error('Set BIRDEYE_API_KEY to run ath backfill'); process.exit(1); }
  const { closeDb } = await import('@scanner/core');
  runAthBackfillOnce(adapter, {
    capPerCycle: 20, paceMs: 1_100, minLiquidityUsd: DEFAULT_POSTDUMP_CONFIG.minLiquidityUsd,
  })
    .then(async (r) => { console.log('ath-backfill', r); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
