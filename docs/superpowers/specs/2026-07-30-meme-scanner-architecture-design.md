# Architecture Design — Meme Coin Research Scanner

**Status:** Approved design (v1 architecture)
**Date:** 2026-07-30
**Source PRD:** [`thinking-source/prd-meme-scanner.md`](../../../thinking-source/prd-meme-scanner.md)
**Scope of this doc:** Full v1 architecture covering milestones M0–M4. Implementation proceeds one milestone at a time; each milestone gets its own implementation plan.

---

## 0. Decisions locked in brainstorming

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Spec scope | Full architecture (M0–M4) up front | User wants the complete picture before building |
| Environment | Greenfield | No existing VPS/bots/DB to inherit |
| Hosting | Local-first (Docker Compose); defer production | Zero cost, fast iteration. 24/7 alerting goal deferred to a later always-on host |
| Data sources (real) | DEX Screener (keyless) + Helius | Only sources with access in v1 |
| Data sources (deferred) | Birdeye, RugCheck, Cielo | No keys yet — built as disabled, interface-conformant adapters |
| Holders / safety / wallet PnL | Derived from Helius transaction data in v1 | Per PRD risk mitigation; accept partial coverage |
| DB access | Drizzle ORM + Postgres | SQL-first, type-safe, tiny worker runtime, good for time-series |
| Repo | Monorepo, npm workspaces | Web + workers share one typed core; no pnpm/Turborepo needed at this scale |
| Pipeline orchestration | Postgres-backed work queue + in-process scheduler | Least infra; no Redis; runnable as one dev process or split under PM2 in prod |

**Non-goals (from PRD, reaffirmed):** no trade execution, no wallet connection, no financial-advice output, Solana-only, single-user auth, responsive web only, free tiers only.

---

## 1. Repo topology (monorepo, npm workspaces)

```
hawknrabbit/
├─ apps/
│  ├─ web/                 # Next.js App Router — dashboard, detail, wallets, alerts, journal
│  └─ workers/             # entrypoints: discovery, enrichment, scorer, alerter,
│  │                       #   wallet-ingester, orchestrator
├─ packages/
│  └─ core/                # shared brain — imported by BOTH web and workers
│     ├─ db/               # Drizzle schema, migrations, client
│     ├─ adapters/         # one module per source behind a common Source interface
│     ├─ scoring/          # pure scoring engine + versioned config
│     ├─ ratelimit/        # token-bucket queue (Postgres-backed)
│     ├─ alerts/           # rule evaluators + Telegram delivery
│     └─ types/            # shared domain types
├─ docker-compose.yml      # Postgres (+ optional adminer)
├─ .env.example
└─ docs/superpowers/specs/
```

**Hard constraint:** the frontend NEVER calls external APIs. `apps/web` API routes read Postgres only; all external I/O happens in `apps/workers`.

---

## 2. Data model (Postgres via Drizzle)

Snapshots are append-only time series; "current state" is a view over the latest snapshot. History is the product's edge (holder-growth divergence, score momentum, quiet accumulation).

| Table | Purpose | Key columns |
|-------|---------|-------------|
| `tokens` | One row per discovered token | `ca` (PK, mint), name, symbol, first_seen_at, pair_created_at, watchlist (bool) |
| `token_snapshots` | Append-only time series | token_ca, ts, price, mcap, liquidity, vol_24h, holder_count, tracked_wallet_count, source |
| `safety_checks` | Latest + historical gate results | token_ca, ts, lp_locked, mint_revoked, freeze_revoked, honeypot, bundled_pct, sniper_pct, passed (bool), fail_reasons (text[]) |
| `score_history` | Append-only; momentum needs this | token_ca, ts, conviction (0–100), sub_scores (jsonb), gates (jsonb), config_version (fk) |
| `wallets` | Tracked smart-money | address (PK), label, source, tags (text[]), win_rate, pnl_summary (jsonb) |
| `wallet_events` | Buys/sells from Helius | wallet, token_ca, ts, side, sol_amount, token_amount, tx_sig (unique) |
| `alerts` | Fired alerts | id, type, token_ca, ts, payload (jsonb), acknowledged (bool), dedup_key (unique) |
| `trades` | Journal (M4) | token_ca, plan (jsonb), outcome, followed_plan (bool), note, opened_at, closed_at |
| `config_versions` | Frozen scoring configs | version (PK), weights_thresholds (jsonb), created_at |
| `raw_responses` | Debug / re-score, 7-day TTL | source, endpoint, token_ca, ts, body (compressed) |
| `job_state` | Orchestrator + rate-limit buckets | job_name, last_run_at, next_run_at, cursor, bucket_tokens, bucket_refilled_at |

Every stored score carries its `config_version` so historical scores stay interpretable after weight retuning (PRD auditability + backtesting). The data model does not hard-wire a single owner, leaving multi-user possible in v2 without migration pain.

---

## 3. Adapters + pipeline data flow

### Common source interface

Every source implements one interface so an outage degrades a sub-score to "stale" rather than crashing the pipeline:

```ts
type Result<T> =
  | { status: 'ok'; data: T; fetchedAt: Date }
  | { status: 'stale'; reason: string }
  | { status: 'error'; reason: string };

interface Source {
  name: string;
  enabled: boolean;               // Birdeye/RugCheck/Cielo = false until keys exist
  fetch(req): Promise<Result<T>>; // never throws
}
```

- **Real in v1:** `DexScreenerAdapter` (keyless discovery: new pairs, price, vol, liquidity), `HeliusAdapter` (token authorities, transactions, holder derivation, wallet events).
- **Deferred (built but `enabled: false`):** `BirdeyeAdapter`, `RugCheckAdapter`, `CieloAdapter`. Flip `enabled` when keys arrive; no other code changes.

### Tiered flow (cheap wide → expensive narrow)

```
discovery (DexScreener, 60–120s)
  → upsert tokens + token_snapshots
  → stage-3 filter (mcap band, min liquidity, age)
       → enrichment (Helius, 5–15 min, survivors only)
            → safety_checks (hard gates)
            → scorer (pure fn) → score_history
                 → alerter (evaluate 3 rules) → Telegram + alerts
wallet-ingester (Helius, watched wallets) → wallet_events → convergence alert
```

### Rate limiting

Postgres-backed **token bucket per source** in `job_state`. As a source nears budget, the orchestrator *widens* that job's interval rather than dropping data (graceful degradation). Buckets persist across restarts. Per-source call budgets documented before build (PRD cost ceiling).

### Raw response retention

All external responses saved (compressed) to `raw_responses` with a 7-day TTL for debugging and re-scoring history against new config versions.

---

## 4. Scoring engine (pure, deterministic, versioned)

A single pure function — no I/O, trivially testable, re-runnable over stored history for backtests:

```ts
score(snapshot, safety, marketContext, config) → {
  gates:      { lp, mint, freeze, honeypot, supplyConcentration },  // stage 4
  subScores:  { narrative, scan, onchain, community, structure },   // stages 2,3,5,6,7*
  conviction: 0–100,
  configVersion
}
```

### Rules

- **Hard gates first (stage 4):** any gate fail → `conviction = 0`; token routed to the "Failed safety" list **with the failing reason** (never silently hidden — trust requires seeing why). A passing token proceeds to weighted sub-scores.
  - LP locked or burned
  - Mint authority revoked AND freeze authority revoked
  - No honeypot behavior / transfer tax within tolerance
  - Bundled + sniper-held supply below threshold (default 20%)
- **Additive sub-score weights (all in `config_versions`; zero magic numbers in code), renormalized to sum to 100:**
  - Narrative 15, Scan 15, On-chain/whales 35 (heaviest), Community 10, Structure 15 (stage-7's reallocation until the journal matures). Sum = 90 → renormalized to 100 (weights are relative; the config stores raw weights and the engine normalizes).
- **Market context (stage 1) is a multiplicative regime modifier, not an additive slice** — this resolves the PRD's dual description ("10% weight" *and* "global modifier"). Computed once globally per cycle (BTC MA-regime check, SOL strength, aggregate meme volume) and applied as a multiplier `m` on the summed sub-scores, default config range `[0.85, 1.10]`. The PRD's "10%" is realized as this modifier's swing magnitude (≈±10%), which better expresses the trading intent — a risk-off regime should drag *all* scores down proportionally, not merely subtract a fixed 10 points. `conviction = clamp(0, 100, Σ(subScoreᵢ × weightᵢ_normalized) × m)`.
- **Narrative (stage 2)** is manual in v1: human note + score override on the detail page feeds the sub-score; absent an override, contributes a neutral default.
- Recomputed whenever new data lands; **every result appended to `score_history`** so momentum (6h delta) and backtests work.

---

## 5. Frontend (Next.js App Router — dark, dense, delta-first)

Five pages, all reading only the app's own API routes (which read Postgres). Auto-refresh every 15–30s. Global persistent disclaimer: *research signals, not financial advice*.

| Page | Priority | Core requirements |
|------|----------|-------------------|
| **Scanner dashboard** `/` | P0 | Virtualized sortable table (TanStack Table + Virtual). Columns: token/CA/age, conviction, per-stage sub-scores, mcap, liquidity, vol/mcap ratio, holders + Δ24h, tracked-wallet count, score momentum (6h delta), freshness. Default sort conviction desc; secondary sorts any column. Filters: mcap band, age, min liquidity, safety-passed (default on), min score. **Delta highlighting** on score/holder/smart-money changes since last refresh. Stale cells (>2× poll interval) visibly flagged. Row → detail. |
| **Token detail** `/token/[ca]` | P0 | Identity + copy CA + out-links (DEX Screener, GMGN, Solscan). Expandable 7-stage checklist: pass/warn/fail per rule with **value vs threshold** (e.g. "Top 10: 18.2% — pass, ≤25%"). Time-series charts from own DB: conviction history, holder history, cumulative tracked-wallet position, price overlay — the **divergence hero chart** (holders/smart-money up, price flat). Bubblemaps iframe. Smart-money-holds section (which tracked wallets, entry px/time, realized PnL). Manual narrative note + score override + watchlist toggle. |
| **Wallet watch** `/wallets` | P0 | CRUD (address, label, source, tags). Per-wallet recent buys/sells feed + win-rate/PnL (computed from `wallet_events`). "Harvest" helper: given a past runner's CA, list its early profitable wallets as candidates. Trigger source for convergence alerts. |
| **Alerts center** `/alerts` | P0 (delivery) | In-app alert log with unread/acknowledged state; every alert deep-links to token detail. Rule *builder* is P1. |
| **Trade journal** `/journal` | P1 | New entry pre-fills from detail; requires stage-7 plan before save (entry price, size, TP ladder + tranche %, invalidation checklist — thesis triggers, not only price). On close: outcome + mandatory "followed plan? y/n + note". Stats: PnL split by plan-followed vs plan-broken, win rate, avg loss on broken-plan trades. |

Charts via a lightweight library (Recharts or visx).

---

## 6. Alerts delivery

Three hardcoded-but-parameterized rules (thresholds in config), evaluated by the alerter after each score / wallet-event cycle:

1. **Convergence** — ≥ N tracked wallets buy the same CA within T hours (default 3 / 6h).
2. **Score momentum** — conviction rises ≥ X points within 6h (default 20).
3. **Safety break** — a held/watchlisted token fails a hard gate (LP/authority change) → **highest priority**.

Delivery: **Telegram Bot API** (bot token + chat id in env) plus the in-app `alerts` log. Each message deep-links to `/token/[ca]`. **Dedup** via an `alerts.dedup_key` (type + token + window bucket) so the same alert does not re-fire every cycle. P1 adds a user-composable rule builder (condition + threshold + window) persisted to a `rules` table.

---

## 7. Auth

Single-user, deliberately minimal. One shared secret in env → a signed httpOnly session cookie, enforced by Next.js middleware across all pages and API routes. No user table, no social login, no registration. Multi-user is not precluded by the data model but is out of scope for v1.

---

## 8. Error handling, reliability, testing

- **Graceful degradation:** adapters return `ok | stale | error`, never throw into the pipeline. A failing source freezes its sub-score at last-known and marks it stale; the token still scores on available data.
- **Freshness honesty:** every metric stores its fetch timestamp; the UI renders age and flags stale (>2× its poll interval). Non-negotiable trust requirement — stale data is flagged, never hidden.
- **Worker health:** orchestrator heartbeat in `job_state`; a stalled job (no run within 2× its interval) fires a Telegram ops alert. Under PM2 in prod, process restart handles crashes.
- **Latency targets (PRD):** dashboard < 2s; discovery-to-first-score < 3 min; hard-gate re-check on watchlisted tokens ≤ 5 min.
- **Testing strategy:**
  - *Scoring engine* (crown jewel): pure-function unit tests over fixture snapshots — gate-fail → 0, weight math, momentum deltas, config-version pinning. TDD.
  - *Adapters*: tested against recorded `raw_responses` fixtures; no live calls in CI.
  - *Rate-limit bucket*: unit tests for refill / drain / widen logic.
  - *API routes*: integration tests against an ephemeral Postgres (Docker).

---

## 9. Milestone → build order

All of M0–M4 is designed here, but implemented in order; each milestone is its own plan → build cycle.

| M | Ships | Definition of done | Depends on |
|---|-------|--------------------|-----------|
| **M0 — Pipeline spike** | Docker Postgres, Drizzle schema, DexScreener discovery poller, snapshots, Helius hard gates, "failed safety" query | 48h of clean Solana pair data collected; gated list queryable | foundation |
| **M1 — Score + dashboard** | Scoring engine + config versioning, scanner table, token detail (no charts), single-user auth | Ranked list live, refreshing, per-stage breakdown | M0 |
| **M2 — Stage 5 depth** | Wallet-watch CRUD, Helius wallet-event ingester, convergence + momentum + safety-break alerts → Telegram | First convergence alert received on phone | M1 |
| **M3 — History views** | Time-series charts, score momentum, divergence hero chart | Divergence visible for ≥1 real token | M1 (data accrues from M0) |
| **M4 — Journal** | Trade journal + discipline stats | 5 real trades logged against plans | M1 |

---

## 10. Explicitly deferred (v2 / when keys arrive)

Kept honest, not silently dropped:

- Birdeye / RugCheck / Cielo **live** adapters (built as disabled stubs in v1).
- Production hosting + 24/7 uptime (local-first in v1).
- Multi-chain / EVM adapters.
- User-composable alert rule builder (P1).
- Social-mention narrative signal for stage 2 (stays manual in v1).
- Multi-user / public access.

---

## 11. Open questions carried from PRD

1. Cielo free-tier limits for ~50 wallets — moot in v1 (Cielo deferred); revisit when key acquired.
2. Narrative scoring — stays manual in v1 per this design; social-mention spike is a v2/M3+ consideration.
3. Self-host Postgres vs Supabase — resolved: local Docker Postgres for v1; hosting decided at production time.
4. Naming + public product — deferred; single-user data model chosen to keep both paths open.
