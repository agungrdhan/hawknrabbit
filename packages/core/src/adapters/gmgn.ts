import { ok, err, stale, type Result } from '../types/domain.js';

// Unofficial GMGN endpoint (no key). Cloudflare-protected: expect 403/429 at any time.
// The circuit breaker below makes a block cheap (one log line, 30min backoff) instead of
// 20 doomed fetches per cycle.
//
// CAPTURE STATUS (2026-08-02): all four candidate endpoints (token_stat, security,
// token_wallet_tags_stat, quotation/v1/tokens) returned Cloudflare "Attention Required"
// HTML (HTTP 403) for a live pump.fun CA — see task-1-report.md. The fixture below and the
// field mapping are therefore SYNTHETIC, not a live capture. Field names and percent scale
// were cross-checked against multiple independent open-source GMGN integrations (not
// official docs — none exist): they consistently show token_stat/token_info percentage
// fields (top_10_holder_rate, top_bundler_trader_percentage, suspected_insider_hold_rate /
// rat_trader_amount_rate, top_entrapment_trader_percentage) as 0-1 ratios that must be
// multiplied by 100, and token_wallet_tags_stat wallet-tag fields (fresh_wallets,
// bundler_wallets, holder_count) as plain counts. This adapter targets token_stat.
const TOKEN_STAT_URL = (ca: string) => `https://gmgn.ai/api/v1/token_stat/sol/${ca}`;
const BROWSER_HEADERS = (ca: string) => ({
  'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  accept: 'application/json',
  referer: `https://gmgn.ai/sol/token/${ca}`,
});
const DEFAULT_TRIP_THRESHOLD = 5;
const DEFAULT_COOLDOWN_MS = 30 * 60_000;

export interface GmgnTokenStats {
  topHoldersPct: number | null; // 0-100
  bundlerPct: number | null; // 0-100
  phishingPct: number | null; // 0-100
  insidersPct: number | null; // 0-100
  holders: number | null;
  freshWallets: number | null;
  bundledWallets: number | null;
  devPct: number | null; // 0-100
  snipersPct: number | null; // 0-100
  rugPct: number | null; // 0-100
  totalFeesSol: number | null; // absolute SOL amount — never percent-scaled
  athMcap: number | null; // absolute USD amount — never percent-scaled
  raw: unknown;
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}
function pct(v: unknown): number | null {
  const n = num(v);
  if (n == null) return null;
  // GMGN's token_stat rate/percentage fields are 0-1 fractions (verified against
  // multiple independent third-party GMGN integrations that document the same fields as
  // "ratio" scale — see comment above). Convert to 0-100 to match GmgnTokenStats.
  return n * 100;
}

/** Pure: the twelve wallet-intel stats from a GMGN token_stat body. Never throws. */
export function parseTokenStats(body: unknown): Omit<GmgnTokenStats, 'raw'> {
  const empty = {
    topHoldersPct: null, bundlerPct: null, phishingPct: null, insidersPct: null,
    holders: null, freshWallets: null, bundledWallets: null,
    devPct: null, snipersPct: null, rugPct: null, totalFeesSol: null, athMcap: null,
  };
  const data = (body as { data?: unknown } | null | undefined)?.data;
  if (!data || typeof data !== 'object') return empty;
  const d = data as Record<string, unknown>;
  return {
    // Field names per the captured (synthetic) fixture, with `??` fallbacks to the other
    // candidate names the research comment above cross-checked (I4: the adapter's own
    // comment names candidates this mapping didn't try). Each `??` chain picks the raw
    // (still-unscaled) value first, THEN passes it through pct()/num() -- coercion must
    // happen after candidate selection, not before, or a present-but-wrong-shape first
    // candidate could mask a valid second one.
    holders: num(d.holder_count),
    topHoldersPct: pct(d.top_10_holder_rate),
    bundlerPct: pct(d.top_bundler_trader_percentage ?? d.bundler_trader_percentage),
    phishingPct: pct(d.top_entrapment_trader_percentage ?? d.entrapment_trader_percentage),
    insidersPct: pct(d.suspected_insider_hold_rate ?? d.rat_trader_amount_rate ?? d.insider_percentage),
    // fresh/bundled wallet counts: token_stat likely doesn't carry these at all (see the
    // README note below) -- token_wallet_tags_stat is the researched candidate endpoint,
    // unverified while GMGN is blocked. Fallbacks kept here so a future unblock can
    // confirm/deny without another code change.
    freshWallets: num(d.fresh_wallet_count ?? d.fresh_wallets),
    bundledWallets: num(d.bundled_wallet_count ?? d.bundler_wallets),
    // Post-dump fields (M4). Candidate chains follow the same I4 pattern as above: raw
    // `??` selection across researched candidate names, THEN coercion. totalFeesSol and
    // athMcap are absolute values (SOL / USD respectively), never ratio-scaled -- num(),
    // not pct(), even though they sit alongside percent fields here.
    devPct: pct(d.dev_hold_rate ?? d.dev_percentage ?? d.creator_hold_rate),
    snipersPct: pct(d.sniper_hold_rate ?? d.top_sniper_hold_rate ?? d.snipers_percentage),
    rugPct: pct(d.rug_ratio ?? d.dev_rug_ratio),
    totalFeesSol: num(d.total_fees_sol ?? d.fees_sol ?? d.creator_fee_sol),
    athMcap: num(d.max_marketcap ?? d.ath_market_cap ?? d.max_market_cap),
  };
}

export interface GmgnAdapterOpts { tripThreshold?: number; cooldownMs?: number }

export class GmgnAdapter {
  readonly name = 'gmgn';
  readonly enabled = true; // no key needed; availability is governed by the circuit
  private consecutiveFailures = 0;
  private trippedAtMs: number | null = null;
  private readonly tripThreshold: number;
  private readonly cooldownMs: number;
  constructor(
    private readonly fetchImpl: typeof fetch = globalThis.fetch,
    private readonly nowMs: () => number = Date.now,
    opts?: GmgnAdapterOpts,
  ) {
    this.tripThreshold = opts?.tripThreshold ?? DEFAULT_TRIP_THRESHOLD;
    this.cooldownMs = opts?.cooldownMs ?? DEFAULT_COOLDOWN_MS;
  }

  async fetchTokenStats(ca: string): Promise<Result<GmgnTokenStats>> {
    if (this.trippedAtMs != null) {
      if (this.nowMs() - this.trippedAtMs < this.cooldownMs) return stale('gmgn circuit open (cooldown)');
      this.trippedAtMs = null;
      this.consecutiveFailures = 0;
    }
    try {
      const res = await this.fetchImpl(TOKEN_STAT_URL(ca), { headers: BROWSER_HEADERS(ca) });
      if (!res.ok) return this.fail(`gmgn HTTP ${res.status}`);
      const body = await res.json();
      this.consecutiveFailures = 0;
      return ok({ ...parseTokenStats(body), raw: body }, new Date());
    } catch (e) {
      return this.fail(`gmgn fetch failed: ${(e as Error).message}`);
    }
  }

  private fail(reason: string): Result<GmgnTokenStats> {
    this.consecutiveFailures++;
    if (this.consecutiveFailures >= this.tripThreshold) this.trippedAtMs = this.nowMs();
    return err(reason);
  }
}
