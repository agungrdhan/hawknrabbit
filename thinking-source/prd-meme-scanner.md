# PRD — Meme Coin Research Scanner

**Working name:** Scanner (placeholder — naming TBD)
**Author:** Agung
**Status:** Draft v0.1
**Last updated:** 30 July 2026

---

## 1. Overview

A web-based research scanner that continuously evaluates newly launched and trending meme coins (Solana-first) against a structured 7-stage research framework, producing a ranked list with a 0–100 conviction score per token. The tool replaces hours of manual tab-hopping across DEX Screener, GMGN, Bubblemaps, and block explorers with a single dashboard that surfaces *what changed* and *why it matters*.

**The core thesis:** the edge in meme coin hunting is not speed of execution — it is systematic, repeatable research plus discipline. Third-party dashboards show the present; this tool stores history, so signals that only exist as *trends over time* (holder growth divergence, score momentum, quiet whale accumulation) become visible.

**Primary user (v1):** the builder himself — a solo trader/researcher. Multi-user and public access are explicitly out of scope for v1 but the data model should not preclude them.

---

## 2. Goals and non-goals

### Goals
1. Reduce time from "token appears" to "researched verdict" from ~30–60 minutes of manual work to under 2 minutes of reading a pre-computed score breakdown.
2. Never surface a token that fails hard safety gates (LP, mint authority, honeypot) as a candidate.
3. Detect the accumulation-divergence pattern automatically: holder count and smart-wallet inflow rising while price is flat.
4. Push high-signal alerts (wallet convergence, score momentum) to Telegram so the tool works while the user sleeps.
5. Enforce trading discipline via a built-in journal tied to the stage-7 plan (entry, sizing, TP ladder, invalidation).

### Non-goals (v1)
- **No trade execution.** This is a research tool. No wallet connection, no swaps, no order routing.
- **No financial advice output.** Scores are research signals, not recommendations; the UI must state this.
- No multi-chain support (Solana only in v1; EVM adapters are a v2 concern).
- No social login / multi-tenant auth (single-user, simple auth).
- No mobile app (responsive web is sufficient).
- No paid data sources in v1 (free tiers only; upgrade paths noted per source).

---

## 3. The framework (scoring foundation)

The scanner encodes the 7-stage research funnel. Stages map to sub-scores and gates:

| # | Stage | Role in engine | Weight |
|---|-------|----------------|--------|
| 1 | Market context | Global modifier (applies to all tokens) | 10% |
| 2 | Narrative | Sub-score (partially manual in v1) | 15% |
| 3 | Scan & shortlist | Candidate filter + sub-score | 15% |
| 4 | Token safety audit | **Hard gates** — any fail forces score to 0 | gate |
| 5 | On-chain & whales | Sub-score (heaviest weight) | 35% |
| 6 | Community pulse | Sub-score (lightest in v1 — hardest to automate) | 10% |
| 7 | Entry & risk plan | Not scored — powers the Journal module | 15%* |

\* Stage 7's 15% is reallocated in v1 as a "structure" sub-score (chart consolidation, liquidity depth vs. mcap) until the journal matures. Weights are configurable in a single config file — tuning weights IS the product iteration loop.

### Hard gates (stage 4) — all must pass
- LP locked or burned
- Mint authority revoked (and freeze authority revoked)
- No honeypot behavior / transfer tax within tolerance
- Bundled + sniper-held supply below threshold (default 20%)

A gated token remains visible in a separate "Failed safety" list with the failing reason — never silently hidden (trust requires seeing *why* things were excluded).

---

## 4. Pages and features

### 4.1 Scanner dashboard (home) — P0
The product's core surface. A dense, sortable, virtualized table.

**Requirements**
- One row per candidate token; columns: token (name, CA, age), conviction score, per-stage sub-scores, mcap, liquidity, 24h vol/mcap ratio, holder count + 24h delta, tracked-wallet count, score momentum (6h delta), last-updated timestamp.
- Default sort: conviction score desc. Secondary sorts on any column.
- Filters: mcap band, token age, min liquidity, "safety passed" (default on), min score.
- **Delta-first design:** score changes, new smart-money entries, and holder jumps since last refresh are visually highlighted. The scan loop is "what changed," not "what is."
- Every data cell carries freshness (“as of 45s ago”). Stale data (> 2× its polling interval) is visibly flagged, never hidden.
- Row click → Token detail page.
- Auto-refresh from the app's own API every 15–30s (frontend never calls external APIs).

**User story:** *As a hunter, I open the dashboard in the morning and within 60 seconds know which 2–3 tokens moved up the ranking overnight and why.*

### 4.2 Token detail — P0
One token's full research file.

**Requirements**
- Header: token identity, CA with copy button, links out (DEX Screener, GMGN, Solscan).
- 7-stage checklist: each stage expandable, showing pass/warn/fail per rule with the underlying data value and threshold (e.g. "Top 10 holders: 18.2% — pass, threshold 25%").
- Charts (time-series from own DB): conviction score history, holder count history, tracked-wallet cumulative position, price overlay. The divergence view (holders/smart-money up, price flat) is the hero chart.
- Bubblemaps iframe embed for cluster inspection.
- Smart money section: which tracked wallets hold, entry prices/times, realized PnL on this token.
- Manual inputs: narrative note + narrative score override (stage 2 is human judgment in v1), watchlist toggle.

### 4.3 Wallet watch — P0
Curated smart-money list that powers stage 5.

**Requirements**
- CRUD for tracked wallets: address, label, source (Cielo import / manual / harvested from past winner), tags.
- Per wallet: recent buys/sells feed, win-rate and PnL summary (from Cielo where available; otherwise computed from indexed transactions).
- "Harvest" helper: given a past runner's CA, list its early profitable wallets as tracking candidates.
- Wallet activity is the trigger source for convergence alerts.

### 4.4 Alerts center — P0 (delivery) / P1 (full rule builder)
**Requirements**
- v1 ships three hardcoded but parameterized rules:
  1. **Convergence:** ≥ N tracked wallets buy the same CA within T hours (default 3 wallets / 6h).
  2. **Score momentum:** conviction score rises ≥ X points within 6h (default 20).
  3. **Safety break:** a held/watchlisted token fails a hard gate (LP change, authority change) → highest priority.
- Delivery: Telegram bot push (reuse existing bot pipeline pattern) + in-app alert log with acknowledged/unread state.
- Every alert deep-links to the token detail page.
- P1: user-composable rule builder (condition + threshold + window).

### 4.5 Trade journal — P1
**Requirements**
- New trade entry pre-fills from a token's detail page; requires the stage-7 plan before saving: entry price, size, TP ladder levels + tranche %, invalidation conditions (checklist of thesis-based triggers, not only price).
- On close: outcome, and a mandatory "followed plan? y/n + note" field.
- Stats view: PnL split by plan-followed vs plan-broken; win rate; average loss on broken-plan trades. The point of this page is the mirror, not the accounting.

---

## 5. Scoring engine

- Pure function: `score(token_snapshot, market_context, config) → {gates: [...], sub_scores: {...}, conviction: 0–100}`.
- Deterministic and versioned: every stored score records the config version that produced it, so historical scores remain interpretable after weight changes.
- Recomputed whenever new data lands for a token; every result appended to `score_history` (momentum requires history).
- All thresholds and weights live in one config file — no magic numbers in code.
- Market context (stage 1) is computed once globally (BTC trend from a simple MA regime check, SOL strength, aggregate meme volume) and applied as a modifier to all tokens.

## 6. Data sources and integration requirements

| Source | Used for | Tier | Notes |
|--------|----------|------|-------|
| DEX Screener API | Discovery: new pairs, price, volume, liquidity | Free, keyless | Cheap wide net; poll 60–120s |
| Birdeye API | Holder data, token security, OHLCV | Free tier + key | Spend only on shortlisted tokens; 5–15 min |
| Helius (Solana RPC + API) | Token authorities, transactions, webhooks | Free tier + key | Webhooks for tracked-wallet activity if quota allows |
| RugCheck | Safety audit cross-check | Free | Once per token + on-change re-check |
| Bubblemaps | Cluster visualization | Free iframe embed | Detail page only; no data ingestion v1 |
| Cielo | Wallet tracking, PnL, Telegram feed | Free tier / API | Backbone of stage 5; evaluate quota early |

**Integration requirements**
- One adapter module per source behind a common interface; a source outage degrades its sub-score to "stale," never crashes the pipeline.
- Central rate-limit queue per source (token bucket). Budgeted call plan documented per source before build.
- Tiered polling: cheap discovery wide, expensive enrichment narrow (only tokens passing stage-3 filters).
- All raw responses stored (compressed) for 7 days for debugging/re-scoring.

## 7. Architecture and stack

- **Frontend:** Next.js (App Router), Tailwind, virtualized table (TanStack Table + Virtual). Dark, dense, delta-highlighting UI.
- **Backend/workers:** Node.js worker processes under PM2 on existing VPS (same operational pattern as current bots). Jobs: discovery poller, enrichment poller, wallet-activity ingester, scorer, alerter.
- **Database:** Postgres (Supabase acceptable if managed hosting preferred). Redis optional in v1 — Postgres + in-memory cache is sufficient at single-user scale.
- **Realtime:** frontend polls own API (15–30s). No websockets in v1.
- **Alerts:** Telegram Bot API.
- **Auth:** single-user token/password. Nothing fancier.

**Core tables (indicative):** `tokens`, `token_snapshots` (time-series: holders, liquidity, mcap, vol), `safety_checks`, `wallets`, `wallet_events`, `score_history`, `alerts`, `trades` (journal), `config_versions`.

## 8. Non-functional requirements

- **Freshness honesty:** every displayed metric shows its age; stale flagged, never hidden. This is a trust requirement, not a nice-to-have.
- **Cost ceiling:** v1 runs on free API tiers + existing VPS. Document per-source call budgets; the pipeline must degrade gracefully (widen intervals) when nearing quota, not silently drop data.
- **Reliability:** workers restart via PM2; a dead worker triggers a Telegram ops alert within 5 minutes.
- **Latency targets:** dashboard loads < 2s; discovery-to-first-score < 3 min for a new token; hard-gate re-check on watchlisted tokens ≤ 5 min interval.
- **Auditability:** for any score, the UI can show exactly which rule produced which points from which data value.
- **Compliance posture:** visible disclaimer that outputs are research signals, not financial advice; no execution features.

## 9. Milestones

| Phase | Scope | Definition of done |
|-------|-------|--------------------|
| **M0 — Pipeline spike** | Discovery poller + Postgres snapshots + hard gates for one source | 48h of clean Solana pair data collected; gated list queryable |
| **M1 — Score + dashboard** | Scoring engine v1, scanner table, token detail (no charts) | Ranked list live, refreshing, with per-stage breakdown |
| **M2 — Stage 5 depth** | Wallet watch CRUD, Cielo/Helius wallet events, convergence alert → Telegram | First convergence alert received on phone |
| **M3 — History views** | Time-series charts, score momentum, divergence hero chart | Divergence visible for at least one real token |
| **M4 — Journal** | Trade journal + discipline stats | 5 real trades logged against plans |

## 10. Success metrics (v1, self-use)

- Research time per token: < 2 min from alert to verdict (baseline ~30–60 min manual).
- ≥ 80% of tokens that pumped >3x from the tracked universe had a conviction score ≥ 60 *before* the move (backtest against stored history).
- Zero hard-gate failures among tokens the user actually entered.
- 100% of executed trades have a journal entry with a pre-written plan.
- Tool consulted daily for 30 consecutive days (retention against own laziness).

## 11. Risks and mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Free-tier API quotas too small for enrichment breadth | Fewer tokens scored deeply | Tiered polling; aggressive stage-3 filtering; budget doc per source; paid tier as clear upgrade path |
| GMGN-style data (sniper/bundle %) lacks official API | Weaker stage-4/5 automation | Compute from Helius transaction data + RugCheck; accept partial coverage in v1 |
| Scoring weights are wrong at launch | Misleading rankings | Config-versioned scores + stored history enable backtesting; treat tuning as the core iteration loop |
| Smart-money list quality decays | Stage 5 signal degrades | Rolling wallet win-rate; auto-flag wallets whose recent PnL turns negative |
| Solo-builder scope creep | Nothing ships | P0/P1 discipline; M0–M2 before any polish; journal (M4) intentionally last |
| Over-trusting the tool | Financial harm | Disclaimers; journal discipline stats; scores framed as research aid, base rate warnings in UI |

## 12. Open questions

1. Cielo free-tier limits — enough for ~50 tracked wallets? (Validate in M0.)
2. Narrative scoring (stage 2): keep manual in v1, or spike a lightweight social-mention signal (e.g. X keyword velocity) in M3?
3. Self-host Postgres on the VPS vs. Supabase managed — operational preference?
4. Naming + whether this ever becomes a public/shared product (affects auth and data-model decisions only marginally in v1, but worth deciding before M2).
