# M2 Design — Wallet Watch, Alerts, Telegram, On-chain Scoring

**Status:** Approved design (brainstormed 2026-07-30, resumed after the M1.5/M1.6 detour)
**Date:** 2026-07-31
**Branch:** `m2-wallets-alerts`, off merged `main` (M0–M1.6).
**Spec milestone:** M2 — "Stage 5 depth" (architecture spec §9). **DoD: first convergence alert received on phone.**

## 0. Decisions locked in brainstorming

| Decision | Choice |
|---|---|
| Wallet ingestion | **Polling** Helius enhanced transactions per tracked wallet (~90s, cursor per wallet). Webhooks deferred until hosted. |
| On-chain sub-score | **Yes** — config **v2** activates `onchain` (35 weight) from tracked-wallet signals. |
| Telegram | Real bot (user creates via BotFather; `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` in `.env`). Alerter runs **dormant-without-key** (in-app alerts only) until set — same pattern as Helius. |
| PnL | v1 heuristic, computed by query: realized = Σ(sell SOL) − Σ(buy SOL) per wallet/token; a "win" = positive realized net. Cielo refines later. |
| Harvest | On-demand only (button → API → core fn), never in the polling loop. |

**Post-M1.6 additions folded in:** data retention (score_history/token_snapshots now grow ~100–200k rows/day under the firehose — pruning becomes part of this always-on milestone); alert deep links reuse `APP_BASE_URL` (default `http://localhost:3000`).

## 1. Tables (migration 0004)

- **`wallets`** — `address` PK, `label`, `source` (`manual` | `harvest`), `tags` text[], `active` bool default true, `last_processed_sig` text (per-wallet polling cursor), `created_at`.
- **`wallet_events`** — append-only: id, `wallet` FK, `token_ca`, `ts`, `side` (`buy` | `sell`), `sol_amount` double, `token_amount` double, `tx_sig` **unique** (idempotent re-polls). Indexes: (token_ca, ts), (wallet, ts).
- **`alerts`** — id, `type` (`convergence` | `momentum` | `safety_break`), `token_ca`, `ts`, `payload` jsonb, `acknowledged` bool default false, `dedup_key` **unique**.

## 2. Wallet ingester (worker job, ~90s)

Per **active** wallet: fetch Helius enhanced transactions since `last_processed_sig` → pure `parseWalletSwaps` extracts SOL↔token swaps (side, sol_amount, token_amount, token_ca, ts, tx_sig) → insert events (`ON CONFLICT (tx_sig) DO NOTHING`) → advance cursor. Per-wallet try/catch; adapter returns `Result`, never throws. Fixture-locked parser (Helius `SWAP`-type enhanced txs; non-swaps and non-SOL-quoted swaps skipped in v1).

## 3. PnL / stats / aggregates (queries)

- `walletStats(address)` — per-token realized PnL + win-rate + recent events.
- `walletTokenAggregates(cas)` — per token: count of tracked wallets with net positive position, net tracked SOL inflow over 24h. Feeds scoring v2 and the convergence evaluator's UI surface (`tracked-wallet count` dashboard column comes later; not in M2 scope creep — detail page only).

## 4. Harvest helper (on-demand)

`harvestCandidates(ca, cap=20)`: fetch the token's earliest Helius transaction history, identify early buyers, rank by realized profit on that token (sells − buys from the same history), return `{address, firstBuyTs, realizedSol}` candidates. Budgeted: single invocation ≈ a few Helius pages; never scheduled.

## 5. Alert engine (worker job, after scoring, ~2min)

Three **pure evaluators** over query results, thresholds in the versioned config (v2 adds an `alerts` section):

1. **Convergence** — ≥ N distinct tracked wallets **buy** the same CA within T hours (default **3 / 6h**). Dedup: `convergence:{ca}:{floor(now/6h)}`.
2. **Score momentum** — conviction rises ≥ X (default **20**) within 6h (from `score_history`). Dedup: `momentum:{ca}:{floor(now/6h)}`.
3. **Safety break** — a **watchlisted** token whose latest safety check hard-fails when the previous one didn't. Highest priority (🚨). Dedup: `safety:{ca}:{failing-ts}`.

Each fired alert → one `alerts` row (dedup enforced by the unique key, `ON CONFLICT DO NOTHING` — only newly-inserted rows are delivered) → Telegram push. Delivery failure still keeps the in-app row (in-app is source of truth; Telegram best-effort).

## 6. Telegram sender (`core/alerts/telegram.ts`)

`sendTelegram(text)` → Bot API `sendMessage` (HTML parse mode, disable_web_page_preview). `Result`-returning; disabled (single startup log) when `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID` unset. Messages deep-link `${APP_BASE_URL}/token/{ca}`.

## 7. Scoring config v2 (+ on-chain sub-score)

- New immutable `config_versions` row **v2** (v1 kept), `active` flipped: `available.onchain = true`; adds `onchain: { holdersTiers, inflowTiers }` and `alerts: { convergenceWallets: 3, convergenceWindowH: 6, momentumDelta: 20, momentumWindowH: 6 }`.
- Pure `onchainScore(agg, cfg)`: mean of tierScore(tracked holders count) and tierScore(net 24h inflow SOL); **null (unavailable) when the tracked-wallet universe is empty or the token has zero tracked activity** — a token nobody tracked isn't punished, completeness stays honest (matches the M1 partial-scoring principle).
- `scoringInput` gains the aggregates; seed script seeds v2 as active.

## 8. Web

- **`/wallets`** — add wallet (address, label, tags), activate/deactivate, delete; per-wallet recent events + realized PnL/win-rate; **Harvest box** (paste CA → ranked candidates → one-click add). APIs: `GET/POST /api/wallets`, `PATCH/DELETE /api/wallets/[address]`, `GET /api/wallets/[address]/events`, `POST /api/harvest`.
- **`/alerts`** — log (unread highlighted), acknowledge button, deep links to token detail. APIs: `GET /api/alerts`, `POST /api/alerts/[id]/ack`.
- Header gains Wallets / Alerts links (Alerts shows an unread count badge).
- Token detail: "Smart money" placeholder section becomes real — tracked wallets holding this token (from `walletTokenAggregates`/events).

## 9. Retention (folded in from the M1.6 review backlog, sized there)

Hourly prune tier extends to: `score_history` > 14 days, `token_snapshots` > 14 days, `wallet_events` > 30 days, `alerts` acknowledged > 30 days. (`raw_responses` 48h already done.) All intervals in one place with the prune job.

## 10. Env additions

`.env.example` gains `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, `APP_BASE_URL` (default documented). User creates the bot via @BotFather and messages it once (chat id via `getUpdates`; README documents the two-minute setup).

## 11. Non-goals (unchanged)

No trade execution; no Cielo (no key); no webhooks; no user-composable rule builder (P1, later); no dashboard tracked-wallet column (detail page only in M2); charts stay M3.

## 12. Tasks

1. Schema (wallets/wallet_events/alerts) + migration 0004 + retention pruning.
2. Helius wallet-swap parser + `fetchWalletTransactions` (fixtures, TDD).
3. Wallet repo + stats/aggregates/harvest queries.
4. Wallet ingester job + orchestrator wiring.
5. Alert evaluators (pure, TDD) + Telegram sender + alerter job + wiring.
6. Config v2 + `onchainScore` + scoringInput aggregates + seed v2.
7. Web APIs (wallets CRUD/events/harvest, alerts list/ack).
8. Web UI (/wallets, /alerts, nav badge, detail smart-money section).
