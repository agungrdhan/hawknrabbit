import {
  recentBuyEvents, momentumBreakouts, watchlistSafetyBreaks, recentAccumTransitions,
  evaluateConvergence, evaluateMomentum, evaluateSafetyBreak, evaluateAccumulationTransitions,
  formatAlertMessage,
  insertAlerts, telegramEnabled, sendTelegram, DEFAULT_ALERT_CONFIG,
  type AlertConfig, type AlertCandidate,
  getEnv,
} from '@scanner/core';

function baseUrl(): string {
  return process.env.APP_BASE_URL ?? 'http://localhost:3000';
}

/**
 * One alerter tick: gather inputs for all four rules, run the pure
 * evaluators, persist candidates (dedup-safe), then deliver only the
 * genuinely-new ones to Telegram. Each gather phase is isolated in its own
 * try/catch so one broken query doesn't take down the other three rules; a
 * Telegram send failure increments `errors` but never rolls back the
 * already-inserted alert row -- it just won't get re-sent until acked/reset.
 *
 * Accumulation transitions gather via `recentAccumTransitions()` (all CAs with any
 * accumulation_checks history), not a re-derivation of the detector's banded target set --
 * this keeps the alerter decoupled from accumulation-sampler config (mcapMin/mcapMax/cap) it
 * otherwise has no reason to know about. The pure evaluator does the actual transition
 * filtering, so most rows here are steady-state and simply won't fire.
 */
export async function runAlertsOnce(
  cfg: AlertConfig,
): Promise<{ fired: number; delivered: number; errors: number }> {
  const now = new Date();
  let errors = 0;

  const candidates: AlertCandidate[] = [];

  try {
    const buys = await recentBuyEvents(cfg.convergenceWindowH);
    candidates.push(...evaluateConvergence(buys, cfg, now));
  } catch (e) {
    errors++;
    console.error('alerter: convergence gather failed:', (e as Error).message);
  }

  try {
    const rows = await momentumBreakouts(cfg.momentumWindowH, cfg.momentumDelta);
    candidates.push(...evaluateMomentum(rows, cfg, now));
  } catch (e) {
    errors++;
    console.error('alerter: momentum gather failed:', (e as Error).message);
  }

  try {
    const rows = await watchlistSafetyBreaks();
    candidates.push(...evaluateSafetyBreak(rows));
  } catch (e) {
    errors++;
    console.error('alerter: safety gather failed:', (e as Error).message);
  }

  try {
    const rows = await recentAccumTransitions();
    candidates.push(...evaluateAccumulationTransitions(rows, now));
  } catch (e) {
    errors++;
    console.error('alerter: accumulation gather failed:', (e as Error).message);
  }

  let newAlerts: AlertCandidate[] = [];
  try {
    newAlerts = await insertAlerts(candidates);
  } catch (e) {
    errors++;
    console.error('alerter: insertAlerts failed:', (e as Error).message);
  }

  let delivered = 0;
  if (telegramEnabled()) {
    for (const a of newAlerts) {
      try {
        const text = formatAlertMessage(a, baseUrl());
        const res = await sendTelegram(text);
        if (res.status === 'ok') delivered++;
        else errors++;
      } catch (e) {
        errors++;
        console.error(`alerter: telegram send failed for ${a.dedupKey}:`, (e as Error).message);
      }
    }
  }

  return { fired: newAlerts.length, delivered, errors };
}

// Entrypoint: `npm run alerter`
if (import.meta.url === `file://${process.argv[1]}`) {
  getEnv();
  const { closeDb } = await import('@scanner/core');
  runAlertsOnce(DEFAULT_ALERT_CONFIG)
    .then(async (r) => { console.log('alerter', r); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
