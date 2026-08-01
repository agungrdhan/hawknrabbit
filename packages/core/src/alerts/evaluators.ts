export interface AlertCandidate {
  type: 'convergence' | 'momentum' | 'safety_break' | 'accumulation';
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

/** Status rank for transition detection: only a strict increase fires. */
const ACCUM_STATUS_RANK: Record<string, number> = { none: 0, watch: 1, accumulation: 2, high_confidence: 3 };

/**
 * Accumulation transitions: fires when a token's LATEST check is 'accumulation' or
 * 'high_confidence' AND its rank strictly exceeds the PREVIOUS check's rank (missing prevStatus
 * treated as 'none'). This means:
 *  - none/watch -> accumulation|high_confidence: fires (a genuine new entry).
 *  - accumulation -> accumulation (steady state): does NOT fire (rank equal).
 *  - high_confidence -> accumulation (downgrade): does NOT fire (rank decreased).
 *  - watch: never fires regardless of prevStatus (watch is explicitly non-alerting, dashboard-only).
 *  - none -> high_confidence (skipping accumulation/watch entirely): fires (still a strict increase).
 * Dedup bucket is a 6h floor of `now`, per plan constraints -- re-running the evaluator against
 * the same status within the same 6h bucket produces the same dedupKey (idempotent, distinct
 * from the alert-config-driven windows the other three rules use).
 */
export function evaluateAccumulationTransitions(
  rows: { tokenCa: string; status: string; prevStatus: string | null }[],
  now: Date,
): AlertCandidate[] {
  const bucket = Math.floor(now.getTime() / (6 * 3_600_000));
  const out: AlertCandidate[] = [];
  for (const row of rows) {
    if (row.status !== 'accumulation' && row.status !== 'high_confidence') continue;
    const from = row.prevStatus ?? 'none';
    const statusRank = ACCUM_STATUS_RANK[row.status] ?? 0;
    const prevRank = ACCUM_STATUS_RANK[from] ?? 0;
    if (statusRank <= prevRank) continue;
    out.push({
      type: 'accumulation',
      tokenCa: row.tokenCa,
      dedupKey: `accum:${row.tokenCa}:${row.status}:${bucket}`,
      payload: { status: row.status, from },
    });
  }
  return out;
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
    case 'accumulation': {
      const status = a.payload.status as string | undefined;
      const from = a.payload.from as string | undefined;
      body = `🧲 <b>Accumulation</b> — ${a.tokenCa} entered ${status} (from ${from})`;
      break;
    }
  }

  return `${body}\n${link}`;
}
