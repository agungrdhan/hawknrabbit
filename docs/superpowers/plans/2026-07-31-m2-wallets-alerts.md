# M2 — Wallets, Alerts, Telegram, On-chain Scoring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Stage-5 depth: tracked-wallet ingestion from Helius, realized-PnL/harvest queries, a 3-rule alert engine with Telegram delivery, scoring config v2 activating the on-chain sub-score, wallets/alerts pages, and firehose-scale retention. DoD: first convergence alert on the phone.

**Architecture:** Follows every established pattern: pure fixture-tested parsers + `Result` adapters, per-item try/catch jobs on orchestrator tiers, versioned immutable config, raw-SQL analytics queries with quoted camelCase aliases, auth-gated API routes reading `@scanner/core`, client components polling own APIs.

**Depends on:** merged `main` (M0–M1.6). Branch `m2-wallets-alerts`.

## Global Constraints

- Adapters return `Result`, never throw; parsers pure + fixture-locked. Jobs: per-item try/catch; one bad wallet/alert never sinks a batch.
- `wallet_events.tx_sig` unique → re-polls idempotent (`ON CONFLICT DO NOTHING`). Alert dedup via `alerts.dedup_key` unique + `ON CONFLICT DO NOTHING`; only NEWLY inserted alerts are delivered to Telegram.
- Alert thresholds live in config v2 (`alerts: { convergenceWallets: 3, convergenceWindowH: 6, momentumDelta: 20, momentumWindowH: 6 }`) — no magic numbers in evaluators.
- Telegram dormant-without-key: missing `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID` → sender disabled, logged once, in-app alerts still written. In-app is source of truth; Telegram best-effort.
- `onchainScore` is **null (unavailable)** when no tracked wallets exist or the token has zero tracked activity — never scored as 0. Config v2 is a NEW immutable row; v1 stays.
- Retention (hourly prune tier): score_history 14d, token_snapshots 14d, wallet_events 30d, acknowledged alerts 30d.
- Ingester caps: `WALLET_TX_PAGE_LIMIT = 50` txs/wallet/cycle; wallets polled sequentially.
- In-agent guards per task: `npm test`, `npm run typecheck`, `npm run typecheck:web`, `npm -w @scanner/web run build`. Integration tests are `*.integration.test.ts`; the CONTROLLER (not task agents) applies migrations/seed to the live DB and restarts services.
- Env: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `APP_BASE_URL` documented in `.env.example`; README gains BotFather setup.

## File Structure

**Created:** `packages/core/src/repo/wallets.ts`, `packages/core/src/queries/wallets.ts`, `packages/core/src/alerts/evaluators.ts`, `packages/core/src/alerts/telegram.ts`, `packages/core/src/repo/alerts.ts`, `apps/workers/src/jobs/walletIngester.ts`, `apps/workers/src/jobs/alerter.ts`, `apps/web/app/wallets/page.tsx`, `apps/web/app/alerts/page.tsx`, `apps/web/src/components/WalletsPanel.tsx`, `apps/web/src/components/AlertsPanel.tsx`, API routes under `apps/web/app/api/{wallets,harvest,alerts}/`, fixtures `packages/core/test/fixtures/helius-wallet-txs.json`, tests colocated.

**Modified:** `packages/core/src/db/schema.ts` (+migration 0004), `packages/core/src/adapters/helius.ts`, `packages/core/src/scoring/config.ts` (v2), `packages/core/src/scoring/score.ts` (onchain), `packages/core/src/queries/dashboard.ts` (scoringInput aggregates), `packages/core/src/repo/snapshots.ts` (retention), `packages/core/src/db/seed.ts` (v2), `packages/core/src/index.ts`, `apps/workers/src/orchestrator.ts`, `apps/workers/src/jobs/scorer.ts`, `apps/web/src/components/Header.tsx`, `apps/web/app/token/[ca]/page.tsx`, `.env.example`, `README.md`.

---

### Task 1: Schema (wallets, wallet_events, alerts) + migration 0004 + retention

**Files:** Modify `packages/core/src/db/schema.ts`, `packages/core/src/repo/snapshots.ts`, `packages/core/src/index.ts`; generate migration 0004; extend `packages/core/src/repo/snapshots.integration.test.ts` (not run in-agent).

**Interfaces:** tables `wallets`, `walletEvents`, `alerts`; `pruneOldRows(): Promise<void>` (replaces the raw-only prune in the orchestrator's hourly tier — keeps `pruneRawResponses` name working by calling through).

- [ ] **Step 1: Append to `packages/core/src/db/schema.ts`:**

```ts
export const wallets = pgTable('wallets', {
  address: text('address').primaryKey(),
  label: text('label').notNull().default(''),
  source: text('source').notNull().default('manual'),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  active: boolean('active').notNull().default(true),
  lastProcessedSig: text('last_processed_sig'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const walletEvents = pgTable('wallet_events', {
  id: serial('id').primaryKey(),
  wallet: text('wallet').notNull().references(() => wallets.address),
  tokenCa: text('token_ca').notNull(),
  ts: timestamp('ts', { withTimezone: true }).notNull(),
  side: text('side').notNull(), // 'buy' | 'sell'
  solAmount: doublePrecision('sol_amount').notNull(),
  tokenAmount: doublePrecision('token_amount').notNull(),
  txSig: text('tx_sig').notNull(),
}, (t) => ({
  bySig: uniqueIndex('wallet_events_sig_idx').on(t.txSig),
  byToken: index('wallet_events_token_ts_idx').on(t.tokenCa, t.ts),
  byWallet: index('wallet_events_wallet_ts_idx').on(t.wallet, t.ts),
}));

export const alerts = pgTable('alerts', {
  id: serial('id').primaryKey(),
  type: text('type').notNull(), // 'convergence' | 'momentum' | 'safety_break'
  tokenCa: text('token_ca').notNull(),
  ts: timestamp('ts', { withTimezone: true }).notNull().defaultNow(),
  payload: jsonb('payload').notNull(),
  acknowledged: boolean('acknowledged').notNull().default(false),
  dedupKey: text('dedup_key').notNull(),
}, (t) => ({
  byDedup: uniqueIndex('alerts_dedup_idx').on(t.dedupKey),
  byTs: index('alerts_ts_idx').on(t.ts),
}));
```
(`uniqueIndex` must be added back to the drizzle-orm/pg-core import.) Note: `wallet_events.token_ca` has NO FK to `tokens` — tracked wallets trade tokens we may not have discovered; events must never be dropped for FK reasons.

- [ ] **Step 2: Run `npm run db:generate`** → migration 0004: three CREATE TABLE + four indexes + FK wallet_events→wallets. Commit SQL + meta.

- [ ] **Step 3: Retention** — in `packages/core/src/repo/snapshots.ts`, extend the prune:

```ts
/** Retention sweep (hourly tier): raw 48h; snapshots+scores 14d; wallet events 30d; acked alerts 30d. */
export async function pruneOldRows(): Promise<void> {
  const db = getDb();
  await db.execute(sql`DELETE FROM raw_responses WHERE ts < now() - interval '48 hours'`);
  await db.execute(sql`DELETE FROM token_snapshots WHERE ts < now() - interval '14 days'`);
  await db.execute(sql`DELETE FROM score_history WHERE ts < now() - interval '14 days'`);
  await db.execute(sql`DELETE FROM wallet_events WHERE ts < now() - interval '30 days'`);
  await db.execute(sql`DELETE FROM alerts WHERE acknowledged = true AND ts < now() - interval '30 days'`);
}
```
Keep `pruneRawResponses` as `export async function pruneRawResponses(): Promise<void> { await pruneOldRows(); }` (orchestrator call sites keep working; add a comment). Export `pruneOldRows` from index.ts, plus `wallets`, `walletEvents`, `alerts` tables.

- [ ] **Step 4: Integration-test extension** (not run): insert a wallet + event, assert `tx_sig` conflict is idempotent (second insert with same sig via `onConflictDoNothing` leaves 1 row).

- [ ] **Step 5: Guards + commit:** `feat(m2): wallets/wallet_events/alerts schema + firehose retention`

---

### Task 2: Helius wallet-swap parser + fetchWalletTransactions

**Files:** Modify `packages/core/src/adapters/helius.ts`, `packages/core/src/index.ts`; create `packages/core/test/fixtures/helius-wallet-txs.json`; extend `packages/core/src/adapters/helius.test.ts`.

**Interfaces:**
- `interface WalletSwap { wallet: string; tokenCa: string; ts: Date; side: 'buy'|'sell'; solAmount: number; tokenAmount: number; txSig: string }`
- `parseWalletSwaps(txs: unknown, wallet: string): WalletSwap[]` (pure)
- `HeliusAdapter.fetchWalletTransactions(wallet: string, beforeSig?: string, untilSig?: string): Promise<Result<{ txs: unknown[]; raw: unknown }>>` — enhanced-transactions endpoint, `type=SWAP`, limit 50, `until` = cursor.

- [ ] **Step 1: Fixture `helius-wallet-txs.json`:**

```json
[
  { "type": "SWAP", "signature": "swap1", "timestamp": 1753900000,
    "feePayer": "WALLET_A",
    "events": { "swap": {
      "nativeInput": { "account": "WALLET_A", "amount": "2000000000" },
      "nativeOutput": null,
      "tokenInputs": [],
      "tokenOutputs": [ { "userAccount": "WALLET_A", "mint": "MEME_1", "rawTokenAmount": { "tokenAmount": "150000000000", "decimals": 6 } } ]
    } } },
  { "type": "SWAP", "signature": "swap2", "timestamp": 1753903600,
    "feePayer": "WALLET_A",
    "events": { "swap": {
      "nativeInput": null,
      "nativeOutput": { "account": "WALLET_A", "amount": "3500000000" },
      "tokenInputs": [ { "userAccount": "WALLET_A", "mint": "MEME_1", "rawTokenAmount": { "tokenAmount": "150000000000", "decimals": 6 } } ],
      "tokenOutputs": []
    } } },
  { "type": "TRANSFER", "signature": "xfer1", "timestamp": 1753905000, "feePayer": "WALLET_A", "events": {} },
  { "type": "SWAP", "signature": "swap3", "timestamp": 1753906000,
    "feePayer": "WALLET_A",
    "events": { "swap": { "nativeInput": null, "nativeOutput": null, "tokenInputs": [], "tokenOutputs": [] } } }
]
```

- [ ] **Step 2: Failing tests** (append to helius.test.ts):

```ts
import { parseWalletSwaps } from './helius.js';
const wtxs = JSON.parse(
  readFileSync(new URL('../../test/fixtures/helius-wallet-txs.json', import.meta.url), 'utf8'),
);

describe('parseWalletSwaps', () => {
  it('extracts buy (SOL in -> token out) and sell (token in -> SOL out)', () => {
    const s = parseWalletSwaps(wtxs, 'WALLET_A');
    expect(s).toHaveLength(2);
    expect(s[0]).toMatchObject({ side: 'buy', tokenCa: 'MEME_1', solAmount: 2, tokenAmount: 150000, txSig: 'swap1' });
    expect(s[1]).toMatchObject({ side: 'sell', tokenCa: 'MEME_1', solAmount: 3.5, txSig: 'swap2' });
    expect(s[0]!.ts).toEqual(new Date(1753900000 * 1000));
  });
  it('skips non-swaps and swaps without a SOL leg; malformed -> []', () => {
    expect(parseWalletSwaps(null, 'W')).toEqual([]);
    expect(parseWalletSwaps(wtxs, 'WALLET_A').some((s) => s.txSig === 'xfer1' || s.txSig === 'swap3')).toBe(false);
  });
});
```

- [ ] **Step 3: Implement in helius.ts:**

```ts
export interface WalletSwap {
  wallet: string; tokenCa: string; ts: Date;
  side: 'buy' | 'sell'; solAmount: number; tokenAmount: number; txSig: string;
}

const LAMPORTS = 1_000_000_000;

interface SwapEvent {
  nativeInput?: { amount?: string } | null;
  nativeOutput?: { amount?: string } | null;
  tokenInputs?: { mint?: string; rawTokenAmount?: { tokenAmount?: string; decimals?: number } }[];
  tokenOutputs?: { mint?: string; rawTokenAmount?: { tokenAmount?: string; decimals?: number } }[];
}
interface WalletTx { type?: string; signature?: string; timestamp?: number; events?: { swap?: SwapEvent } }

function uiAmount(raw?: { tokenAmount?: string; decimals?: number }): number | null {
  if (!raw?.tokenAmount) return null;
  const n = Number(raw.tokenAmount);
  if (!Number.isFinite(n)) return null;
  return n / Math.pow(10, raw.decimals ?? 0);
}

/** Pure: SOL<->token swaps for a wallet from Helius enhanced SWAP transactions. */
export function parseWalletSwaps(txs: unknown, wallet: string): WalletSwap[] {
  if (!Array.isArray(txs)) return [];
  const out: WalletSwap[] = [];
  for (const tx of txs as WalletTx[]) {
    if (tx?.type !== 'SWAP' || !tx.signature || !tx.timestamp) continue;
    const sw = tx.events?.swap;
    if (!sw) continue;
    const solIn = sw.nativeInput?.amount ? Number(sw.nativeInput.amount) / LAMPORTS : 0;
    const solOut = sw.nativeOutput?.amount ? Number(sw.nativeOutput.amount) / LAMPORTS : 0;
    const ts = new Date(tx.timestamp * 1000);
    // Prefer the leg that belongs to THIS wallet (router/aggregator txs can carry
    // other parties' legs); fall back to [0] only when no userAccount matches/exists.
    const pick = (legs?: { userAccount?: string; mint?: string; rawTokenAmount?: { tokenAmount?: string; decimals?: number } }[]) =>
      legs?.find((l) => l.userAccount === wallet) ?? (legs?.some((l) => l.userAccount) ? undefined : legs?.[0]);
    if (solIn > 0 && (sw.tokenOutputs?.length ?? 0) > 0) {
      const t = pick(sw.tokenOutputs);
      if (!t) continue;
      const amt = uiAmount(t.rawTokenAmount);
      if (t.mint && amt !== null) {
        out.push({ wallet, tokenCa: t.mint, ts, side: 'buy', solAmount: solIn, tokenAmount: amt, txSig: tx.signature });
      }
    } else if (solOut > 0 && (sw.tokenInputs?.length ?? 0) > 0) {
      const t = pick(sw.tokenInputs);
      if (!t) continue;
      const amt = uiAmount(t.rawTokenAmount);
      if (t.mint && amt !== null) {
        out.push({ wallet, tokenCa: t.mint, ts, side: 'sell', solAmount: solOut, tokenAmount: amt, txSig: tx.signature });
      }
    }
    // no SOL leg (token-to-token) -> skipped in v1
  }
  return out;
}
```
And the adapter method:
```ts
  async fetchWalletTransactions(
    wallet: string,
    untilSig?: string,
  ): Promise<Result<{ txs: unknown[]; raw: unknown }>> {
    if (!this.enabled) return err('helius disabled: no api key');
    try {
      const qs = new URLSearchParams({ 'api-key': this.apiKey!, type: 'SWAP', limit: '50' });
      if (untilSig) qs.set('until', untilSig);
      const res = await globalThis.fetch(
        `https://api.helius.xyz/v0/addresses/${wallet}/transactions?${qs.toString()}`,
      );
      if (!res.ok) return err(`helius wallet-txs HTTP ${res.status}`);
      const body = await res.json();
      return ok({ txs: Array.isArray(body) ? body : [], raw: body }, new Date());
    } catch (e) {
      return err(`helius wallet-txs fetch failed: ${(e as Error).message}`);
    }
  }
```
NOTE: Helius `until` returns txs NEWER-than-boundary semantics differ by API version; the ingester treats the returned page as "recent txs", dedupes on tx_sig, and stores the newest signature as the cursor — correctness never depends on pagination semantics, only efficiency does.

- [ ] **Step 4: Export** `parseWalletSwaps`, `type WalletSwap` from index.ts. Guards + commit: `feat(m2): wallet-swap parser + fetchWalletTransactions`

---

### Task 3: Wallet repo + stats/aggregates/harvest

**Files:** Create `packages/core/src/repo/wallets.ts`, `packages/core/src/queries/wallets.ts`; modify `packages/core/src/index.ts`; integration-test file `packages/core/src/queries/wallets.integration.test.ts` (not run).

**Interfaces:**
```ts
// repo/wallets.ts
upsertWallet(w: { address: string; label?: string; source?: string; tags?: string[] }): Promise<void>
setWalletActive(address: string, active: boolean): Promise<void>
deleteWallet(address: string): Promise<void>          // deletes its events first (FK)
listWallets(): Promise<WalletRow[]>                    // WalletRow = schema row type
updateWalletCursor(address: string, sig: string): Promise<void>
insertWalletEvents(events: WalletSwap[]): Promise<number>  // ON CONFLICT (tx_sig) DO NOTHING; returns inserted count
// queries/wallets.ts
interface WalletTokenStat { tokenCa: string; realizedSol: number; buys: number; sells: number }
walletStats(address: string): Promise<{ stats: WalletTokenStat[]; winRate: number | null; realizedTotal: number }>
recentWalletEvents(address: string, limit?: number): Promise<WalletEventRow[]>
interface TokenWalletAgg { tokenCa: string; trackedHolders: number; netInflowSol24h: number }
walletTokenAggregates(cas: string[]): Promise<Map<string, TokenWalletAgg>>
tokenTrackedWallets(ca: string): Promise<{ wallet: string; label: string; netSol: number; lastTs: Date }[]>
recentBuyEvents(windowHours: number): Promise<{ tokenCa: string; wallet: string; ts: Date }[]>  // convergence input
harvestCandidates(ca: string, helius: HeliusAdapter, cap?: number): Promise<{ address: string; firstBuyTs: Date; realizedSol: number }[]>
```
Implementation notes (raw SQL, established alias pattern): `realizedSol` = `sum(CASE WHEN side='sell' THEN sol_amount ELSE -sol_amount END)`; `winRate` = wins/decided over tokens with ≥1 sell; `trackedHolders` = wallets with `sum(buy tokenAmount) - sum(sell tokenAmount) > 0` for the CA; `netInflowSol24h` = `sum(CASE buy THEN sol ELSE -sol END)` over 24h. `harvestCandidates`: one `fetchWalletTransactions`-style call is NOT usable (that's per wallet) — instead fetch the TOKEN's enhanced txs (`/v0/addresses/{ca}/transactions?type=SWAP&limit=100` — the mint address's transaction history), `parseWalletSwaps` per feePayer... simpler: parse the same enhanced format; for each tx take `feePayer` as the wallet, reuse the swap-leg extraction by calling `parseWalletSwaps([tx], tx.feePayer)`. Rank: earliest buys first, then realized profit within the fetched window. Exclude wallets already tracked.

- [ ] **Steps:** implement both files per the interfaces (full code discretion — thin Drizzle/SQL wrappers following `queries/dashboard.ts` conventions); export all from index.ts; integration-test file covers upsert/insert-dedupe/stats math on a small fixture set (not run); guards; commit `feat(m2): wallet repo, stats/aggregates, harvest`.

---

### Task 4: Wallet ingester job + orchestrator wiring

**Files:** Create `apps/workers/src/jobs/walletIngester.ts` (+ unit test); modify `apps/workers/src/orchestrator.ts`.

**Interfaces:** `runWalletIngestOnce(helius: HeliusAdapter): Promise<{ walletsPolled: number; eventsInserted: number; errors: number }>` — for each `listWallets()` active wallet: `fetchWalletTransactions(address, cursor)` → `parseWalletSwaps` → `insertWalletEvents` → `updateWalletCursor(newest sig)`; per-wallet try/catch; skip entirely when `!helius.enabled` (return zeros). Orchestrator: new tier `WALLET_INGEST_INTERVAL_MS = 90_000`, guarded by `helius.enabled`, runs before scoring in the tick.

Unit test mocks `@scanner/core` (listWallets → two wallets, one erroring adapter call) asserting counts + cursor update called with the newest signature; entrypoint guard like other jobs. Guards; commit `feat(m2): wallet ingester job + orchestrator tier`.

---

# PART B — Alerts, scoring v2, web (Tasks 5–8)

### Task 5: Alert evaluators (pure, TDD) + Telegram sender + alerter job

**Files:** Create `packages/core/src/alerts/evaluators.ts` (+`evaluators.test.ts`), `packages/core/src/alerts/telegram.ts`, `packages/core/src/repo/alerts.ts`, `apps/workers/src/jobs/alerter.ts` (+ unit test); modify `packages/core/src/index.ts`, `apps/workers/src/orchestrator.ts`, `.env.example`, `README.md`.

**Interfaces:**
```ts
// evaluators.ts — ALL PURE, fully unit-tested (TDD)
interface AlertCandidate { type: 'convergence'|'momentum'|'safety_break'; tokenCa: string; dedupKey: string; payload: Record<string, unknown> }
interface AlertConfig { convergenceWallets: number; convergenceWindowH: number; momentumDelta: number; momentumWindowH: number }
evaluateConvergence(buys: { tokenCa: string; wallet: string; ts: Date }[], cfg: AlertConfig, now: Date): AlertCandidate[]
  // group by token; count DISTINCT wallets with a buy inside the window; >= threshold -> candidate.
  // dedupKey = `convergence:${ca}:${Math.floor(now.getTime() / (cfg.convergenceWindowH * 3600_000))}`
evaluateMomentum(rows: { tokenCa: string; momentum: number }[], cfg: AlertConfig, now: Date): AlertCandidate[]
  // rows precomputed by SQL (latest - oldest conviction in window per token); delta >= momentumDelta -> candidate; same bucketed dedup.
evaluateSafetyBreak(rows: { tokenCa: string; failedAt: Date; failReasons: string[]; prevPassedTs: Date | null }[]): AlertCandidate[]
  // one candidate per row; dedupKey = `safety:${ca}:${failedAt.getTime()}`; payload carries reasons. 🚨 priority flag in payload.
formatAlertMessage(a: AlertCandidate, baseUrl: string): string  // pure; HTML; deep link `${baseUrl}/token/${ca}`
// telegram.ts
sendTelegram(text: string): Promise<Result<{ ok: true }>>  // env TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID via getEnv extension or direct process.env read w/ root-.env already loaded; disabled -> err('telegram disabled') without network. parse_mode HTML, disable_web_page_preview true.
// repo/alerts.ts
insertAlerts(cands: AlertCandidate[]): Promise<AlertCandidate[]>  // insert ON CONFLICT (dedup_key) DO NOTHING **RETURNING** — returns only the genuinely-new ones (these get Telegram'd)
listAlerts(limit?: number): Promise<AlertRow[]>; ackAlert(id: number): Promise<void>; unreadAlertCount(): Promise<number>
// SQL inputs (queries — add to queries/wallets.ts or a small queries/alerts.ts):
momentumBreakouts(windowH: number, minDelta: number): Promise<{ tokenCa: string; momentum: number }[]>
watchlistSafetyBreaks(): Promise<{ tokenCa: string; failedAt: Date; failReasons: string[]; prevPassedTs: Date | null }[]>
  // watchlisted tokens whose LATEST safety has a hard fail (failReasons non-empty) and whose previous check (if any) did not.
```
`runAlertsOnce(cfg)` job: gather inputs (recentBuyEvents(cfg window), momentumBreakouts, watchlistSafetyBreaks) → evaluators → `insertAlerts` → for each NEW alert `formatAlertMessage` + `sendTelegram` (failure logged, not fatal). Counts `{ fired, delivered, errors }`. Orchestrator tier `ALERTS_INTERVAL_MS = 120_000` running AFTER scoring in the tick.

**TDD requirements (evaluators.test.ts):** convergence: 3 wallets same token in-window fires, 2 doesn't, distinctness (same wallet 3× ≠ 3 wallets), out-of-window buys excluded, dedup bucket stable within window; momentum: >= threshold fires, below doesn't; safety_break: candidate carries reasons, dedupKey uses failedAt; formatAlertMessage contains deep link + escapes token symbol-ish payload minimally.

`.env.example` gains the three vars with comments; README gains a "Telegram alerts (2-minute setup)" section (BotFather → token; message the bot; `curl https://api.telegram.org/bot<TOKEN>/getUpdates` → chat id).

Guards; commit `feat(m2): alert engine (3 rules) + telegram delivery + alerter tier`.

---

### Task 6: Scoring config v2 + onchainScore + scoringInput aggregates

**Files:** Modify `packages/core/src/scoring/config.ts`, `packages/core/src/scoring/score.ts` (+ tests), `packages/core/src/queries/dashboard.ts`, `packages/core/src/db/seed.ts`, `apps/workers/src/jobs/scorer.ts`, `packages/core/src/index.ts`.

**Interfaces:**
- `ScoringConfig` gains `onchain: { holdersTiers: Tier[]; inflowTiers: Tier[] }` and `alerts: AlertConfig`; new exported `DEFAULT_V2_CONFIG: ScoringConfig` = `{ ...DEFAULT_V1_CONFIG, version: 'v2', available: { ...available, onchain: true }, onchain: { holdersTiers: [{min:5,score:100},{min:3,score:80},{min:2,score:60},{min:1,score:40},{min:0,score:0}], inflowTiers: [{min:50,score:100},{min:10,score:80},{min:3,score:60},{min:0.5,score:40},{min:0,score:20}] }, alerts: { convergenceWallets: 3, convergenceWindowH: 6, momentumDelta: 20, momentumWindowH: 6 } }`. **v1's `ScoringConfig` type change:** make `onchain`/`alerts` optional fields (`onchain?:`, `alerts?:`) so the stored v1 jsonb row still satisfies the type; loader falls back to `DEFAULT_V2_CONFIG` now.
- `onchainScore(agg: { trackedHolders: number; netInflowSol24h: number } | null, cfg): number | null` — null when `agg` is null OR (holders 0 AND |inflow| === 0) OR `cfg.onchain` absent; else mean of the two tierScores (inflow tier uses max(0, netInflow) — outflow tiers to the 0-tier score).
- `computeScore` input gains `walletAgg: { trackedHolders: number; netInflowSol24h: number } | null`; when `cfg.available.onchain` and `onchainScore` non-null → `subScores.onchain` participates (weight 35 renormalizes in as designed in M1).
- `ScoreInput` extension is backward-compatible: `walletAgg?: … | null` default null (all existing tests compile; add new tests for: onchain participates and shifts renormalization; null agg keeps it unavailable; zero-activity → null not 0).
- Scorer job: fetch `walletTokenAggregates(cas)` once per run; pass per-CA agg into computeScore.
- Seed: `seedConfig()` seeds BOTH v1 (active:false) and v2 (active:true) idempotently.

TDD: extend `score.test.ts` (cases above) + `config.test.ts` (v2 invariants: weights unchanged, onchain available, alert defaults). Guards; commit `feat(m2): config v2 + tracked-wallet onchain sub-score`.

---

### Task 7: Web APIs (wallets CRUD/events/harvest, alerts list/ack)

**Files:** Create `apps/web/app/api/wallets/route.ts` (GET list+stats-lite, POST create), `apps/web/app/api/wallets/[address]/route.ts` (PATCH active/label/tags, DELETE), `apps/web/app/api/wallets/[address]/events/route.ts` (GET recent + stats), `apps/web/app/api/harvest/route.ts` (POST {ca} → candidates), `apps/web/app/api/alerts/route.ts` (GET ?limit + unread count), `apps/web/app/api/alerts/[id]/ack/route.ts` (POST).

All `runtime='nodejs'`, `dynamic='force-dynamic'`, auth-gated by existing middleware (no allowlist changes). Validation on writes (address non-empty base58-ish length 32–44; label string ≤ 64; tags string[] ≤ 10; 400 otherwise — same hard-validation pattern as the narrative route). Harvest route constructs `new HeliusAdapter(getEnv().heliusApiKey)` server-side; 503 with a clear message when disabled. Guards; commit `feat(m2): wallets/harvest/alerts API routes`.

---

### Task 8: Web UI (/wallets, /alerts, nav badge, detail smart-money)

**Files:** Create `apps/web/app/wallets/page.tsx` (server shell) + `apps/web/src/components/WalletsPanel.tsx` (client: add-wallet form, wallet list with active toggle/delete, per-wallet expandable events+PnL, harvest box), `apps/web/app/alerts/page.tsx` + `apps/web/src/components/AlertsPanel.tsx` (client: 15s-polling list, unread highlight, ack button, deep links); modify `apps/web/src/components/Header.tsx` (Wallets + Alerts links; Alerts link shows unread badge polled 30s), `apps/web/app/token/[ca]/page.tsx` (smart-money section: `tokenTrackedWallets(ca)` server-side — table of wallet label/net SOL/last activity; replaces the M2 half of the placeholder; charts note stays for M3).

Style: existing dark/dense conventions (text-xs tables, neutral palette, emerald/red/amber signals). All data via own APIs (client) or core (server components). Guards; commit `feat(m2): wallets + alerts pages, nav badge, smart-money section`.

---

## Self-Review

**1. Design coverage:** §1→T1 (tables/0004/retention ✓ incl. no-FK-on-token_ca rationale); §2→T2+T4 (parser fixtures, cursor, caps, dormant-without-key ✓); §3→T3 (stats/aggs ✓); §4→T3 harvest + T7 route ✓; §5→T5 (3 evaluators, dedup keys, RETURNING-only-new delivery ✓); §6→T5 telegram (dormant, best-effort, deep links) ✓; §7→T6 (v2 immutable row, onchain null-when-untracked, seed both) ✓; §8→T7+T8 (pages/APIs/badge/smart-money) ✓; §9→T1 retention ✓; §10→T5 env+README ✓. DoD path: T1–T5 + user's BotFather setup → convergence alert on phone.

**2. Placeholders:** Tasks 3/7/8 specify interfaces + conventions rather than verbatim bodies — deliberate: they are thin CRUD/SQL/UI following four established, reviewed in-repo patterns (dashboard queries, narrative validation route, FilterBar/DashboardTable idioms), and each names its exact files, signatures, validation rules, and test obligations. No TBDs.

**3. Type consistency:** `WalletSwap` (T2) consumed by `insertWalletEvents` (T3) and ingester (T4); `AlertCandidate`/`AlertConfig` (T5) consumed by repo + job + `DEFAULT_V2_CONFIG.alerts` (T6); `TokenWalletAgg` (T3) feeds `onchainScore`/scorer (T6) and detail UI (T8); `ScoreInput.walletAgg` optional keeps M1 tests compiling.

**Deviations/notes:** `pruneRawResponses` kept as a delegating alias to avoid touching the orchestrator call site in T1 (T4/T5 touch orchestrator anyway; alias removal is cleanup for later). Momentum alert reuses the `momentum6h` SQL family but with config-driven window/threshold (`momentumBreakouts`). The controller (not agents) applies migration 0004 + seed v2 to the live DB and restarts the orchestrator at the end.

## Post-M2 whole-branch review fixes (pre-live-restart)

1. **(Important) Wallet ingester bounded:** poll ≤15 wallets/cycle, least-recently-polled first (rotation via cursor-update ordering) — every other Helius consumer was already bounded; this tier reverted the pattern.
2. **(Important) Momentum guard:** `momentumBreakouts` requires `hard_fail = false` on BOTH endpoints and identical `availability` sets — alerts fire on market movement, not on data arriving (live DB showed 6 of 15 pending candidates were hard-fail-flip artifacts).
3. **(Important) Telegram startup log:** orchestrator logs `telegram enabled|dormant(...)` once — the DoD's most likely failure mode ("set the vars, still nothing") now has a diagnostic.
4. **(Important) Smart-money sign:** `tokenTrackedWallets` netSol flipped to net-bought (buys − sells), matching `netInflowSol24h`'s convention and the section's intent — a holding whale now reads green, not red.
5. **(Important) Harvest honesty:** relabeled "Recent traders" (single newest-50 page — not early buyers; bounded `before`-pagination is backlog) and empty/failure states render a message instead of nothing.
6. **(Important) PnL window labels:** UI shows "Realized (30d)"; the three unwindowed-aggregate docstrings note the `wallet_events` 30-day retention truncation.
7. **(Minors bundled):** `storeRaw` skipped for empty tx pages (junk-row growth); PATCH `/api/wallets/[address]` validates the address (was creating phantom wallets on typo'd URLs); unacked alerts pruned at 90d; README's Telegram section documents `APP_BASE_URL` (deep links on the phone need a LAN/tunnel host); `walletTokenAggregates` + `tokenTrackedWallets` filter `active = true` (deactivating a wallet now consistently removes it from scoring inputs and smart-money display).

