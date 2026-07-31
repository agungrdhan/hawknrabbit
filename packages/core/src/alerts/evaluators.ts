export interface AlertCandidate {
  type: 'convergence' | 'momentum' | 'safety_break';
  tokenCa: string;
  dedupKey: string;
  payload: Record<string, unknown>;
}

export interface AlertConfig {
  convergenceWallets: number;
  convergenceWindowH: number;
  momentumDelta: number;
  momentumWindowH: number;
}

/** Canonical alert defaults -- also used as ScoringConfig.alerts on DEFAULT_V2_CONFIG. */
export const DEFAULT_ALERT_CONFIG: AlertConfig = {
  convergenceWallets: 3, convergenceWindowH: 6, momentumDelta: 20, momentumWindowH: 6,
};

/**
 * Distinct-wallet convergence: for each token, count DISTINCT wallets with a
 * buy whose ts falls within [now - windowH, now]. Fires when that count
 * meets or exceeds cfg.convergenceWallets. The dedup bucket is the window
 * index (now / windowMs, floored), so repeated evaluator runs within the
 * same window produce the same dedupKey -- one alert per token per window.
 */
export function evaluateConvergence(
  buys: { tokenCa: string; wallet: string; ts: Date }[],
  cfg: AlertConfig,
  now: Date,
): AlertCandidate[] {
  const windowMs = cfg.convergenceWindowH * 3_600_000;
  const cutoff = now.getTime() - windowMs;

  const walletsByToken = new Map<string, Set<string>>();
  for (const buy of buys) {
    if (buy.ts.getTime() < cutoff || buy.ts.getTime() > now.getTime()) continue;
    let set = walletsByToken.get(buy.tokenCa);
    if (!set) {
      set = new Set();
      walletsByToken.set(buy.tokenCa, set);
    }
    set.add(buy.wallet);
  }

  const out: AlertCandidate[] = [];
  for (const [tokenCa, wallets] of walletsByToken) {
    if (wallets.size < cfg.convergenceWallets) continue;
    const bucket = Math.floor(now.getTime() / windowMs);
    out.push({
      type: 'convergence',
      tokenCa,
      dedupKey: `convergence:${tokenCa}:${bucket}`,
      payload: { wallets: Array.from(wallets).sort(), windowH: cfg.convergenceWindowH },
    });
  }
  return out;
}

/**
 * Momentum breakout: rows are precomputed by SQL as (latest - oldest conviction
 * in window) per token. Fires when that delta meets or exceeds cfg.momentumDelta.
 */
export function evaluateMomentum(
  rows: { tokenCa: string; momentum: number }[],
  cfg: AlertConfig,
  now: Date,
): AlertCandidate[] {
  const windowMs = cfg.momentumWindowH * 3_600_000;
  const bucket = Math.floor(now.getTime() / windowMs);
  const out: AlertCandidate[] = [];
  for (const row of rows) {
    if (row.momentum < cfg.momentumDelta) continue;
    out.push({
      type: 'momentum',
      tokenCa: row.tokenCa,
      dedupKey: `momentum:${row.tokenCa}:${bucket}`,
      payload: { delta: Math.round(row.momentum * 10) / 10, windowH: cfg.momentumWindowH },
    });
  }
  return out;
}

/**
 * Safety break: one candidate per input row (rows are already filtered by the
 * caller's query to "latest check failed, previous check did not"). dedupKey
 * is keyed on failedAt's exact millisecond, so re-running the evaluator on
 * the same safety_checks row never re-fires.
 */
export function evaluateSafetyBreak(
  rows: { tokenCa: string; failedAt: Date; failReasons: string[]; prevPassedTs: Date | null }[],
): AlertCandidate[] {
  return rows.map((row) => ({
    type: 'safety_break' as const,
    tokenCa: row.tokenCa,
    dedupKey: `safety:${row.tokenCa}:${row.failedAt.getTime()}`,
    payload: { reasons: row.failReasons, priority: 'high' },
  }));
}

/** Minimal HTML escaping for values interpolated into a Telegram HTML message. */
function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function formatAlertMessage(a: AlertCandidate, baseUrl: string): string {
  // Per contract the deep link is built from the raw tokenCa (a validated
  // Solana mint address, not user-supplied text) -- only payload strings
  // sourced from elsewhere (e.g. safety fail reasons) get esc()'d.
  const link = `<a href="${baseUrl}/token/${a.tokenCa}">open</a>`;

  let body: string;
  switch (a.type) {
    case 'convergence': {
      const wallets = (a.payload.wallets as string[] | undefined) ?? [];
      const windowH = a.payload.windowH as number | undefined;
      body =
        `🐋 <b>Convergence</b> — ${wallets.length} tracked wallets bought ` +
        `${a.tokenCa} within ${windowH}h`;
      break;
    }
    case 'momentum': {
      const delta = a.payload.delta as number | undefined;
      const windowH = a.payload.windowH as number | undefined;
      body = `📈 <b>Momentum</b> — ${a.tokenCa} conviction +${delta} over ${windowH}h`;
      break;
    }
    case 'safety_break': {
      const reasons = ((a.payload.reasons as string[] | undefined) ?? []).map(esc);
      body = `🚨 <b>Safety break</b> — ${a.tokenCa} failed: ${reasons.join(', ')}`;
      break;
    }
  }

  return `${body}\n${link}`;
}
