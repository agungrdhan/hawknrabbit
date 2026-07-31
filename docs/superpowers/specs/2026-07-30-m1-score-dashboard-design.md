# M1 Design — Score + Dashboard

**Status:** Approved design (concretizes the architecture spec for milestone M1)
**Date:** 2026-07-30
**Builds on:** [architecture spec](2026-07-30-meme-scanner-architecture-design.md) (§4 scoring, §5 frontend, §7 auth, §9 M1)
**Depends on:** M0 (`packages/core` schema/adapters/gates, `apps/workers` jobs/orchestrator)

M1's Definition of Done (spec §9): *ranked list live, refreshing, with per-stage breakdown* + single-user auth.

---

## 0. Decisions locked in brainstorming

| Decision | Choice |
|----------|--------|
| Partial sub-scores | **Compute available sub-scores, renormalize over their weights, mark per-token `completeness` honestly.** Missing data is never scored as 0. |
| On-chain concentration | Stays a **hard gate only** — NOT also a graded sub-score (no double-counting). |
| Narrative sub-score | Contributes **only when manually rated** for that token; otherwise treated as unavailable (does not dilute). |
| Web app | **Build `apps/web` now** (Next.js App Router + Tailwind + TanStack Table/Virtual) — full dashboard + token detail. |
| Auth | **`APP_PASSWORD` + `SESSION_SECRET`** env vars → login page → signed httpOnly cookie → middleware over all pages + API routes. |
| Charts | **Deferred to M3** (per spec §9). Detail page shows history/smart-money sections as labeled M2/M3 placeholders. |

---

## 1. Scoring engine (concretized)

A pure, versioned function beside the M0 gate engine:

```ts
score(snapshot, safety, marketContext, config) → {
  gates,                       // reused from M0 evaluateGates
  subScores: { scan, structure, narrative },   // only AVAILABLE ones populated in M1
  availability: { scan: true, structure: true, narrative: boolean,
                  onchain: false, community: false },
  completeness: { active: number, total: 5, pending: string[] },
  marketMultiplier: number,    // 1.0 in M1
  conviction: 0–100,
  configVersion,
}
```

### Available sub-scores in M1 (0–100 each, then weighted)

- **Scan (weight 15)** — from the latest DEX Screener snapshot: 24h `vol/mcap` ratio, absolute liquidity floor, token-age band. Config holds the band edges (e.g. vol/mcap tiers) and floors — no magic numbers.
- **Structure (weight 15)** — liquidity depth vs mcap ratio (how "backed" price is). Config holds the tier edges.
- **Narrative (weight 15)** — the manual `narrative_score` override (0–100) stored on the token. Available **only if an override exists** for that token.

### Unavailable in M1 (renormalized out; lit up later)

- **On-chain/whales (35)** → M2 (wallet accumulation). Concentration remains a gate.
- **Community (10)** → later (no social feed).
- **Market context (10% modifier)** → `marketMultiplier = 1.0` until a BTC/SOL regime feed exists (M3-ish).

### Conviction

```
availableWeightSum = Σ weightᵢ over available sub-scores
raw = Σ (subScoreᵢ × weightᵢ) / availableWeightSum           // 0–100, renormalized
conviction = clamp(0, 100, raw × marketMultiplier)
```

If a hard gate fails → `conviction = 0` (M0 gate semantics reused), token routed to the "Failed safety" list with reasons.

### Completeness

Every result carries `completeness = { active, total: 5, pending: [...] }` tracking the **five weighted sub-scores** (scan, structure, narrative, on-chain/whales, community). Example for an un-rated token in M1: `{active: 2, total: 5, pending: ['narrative','on-chain/whales','community']}`. The market-context **multiplier** is not one of the five sub-scores; it is reported separately as `marketMultiplier: 1.0` (neutral) until its feed exists. Surfaced in the UI so a high score from few signals is never mistaken for a fully-researched one. `narrative` counts toward `active` only when rated.

All weights, thresholds, and band edges live in the active `config_versions` row; zero magic numbers in engine code. Every `score_history` row records its `config_version`, so historical scores stay interpretable after retuning.

---

## 2. New DB tables (Drizzle)

- **`config_versions`** — `version` (PK, text e.g. `'v1'`), `weights_thresholds` (jsonb: the full config object), `active` (bool), `created_at`. Seeded with `v1` via a seed script. Changing weights = insert a new version + flip `active`; never mutate.
- **`score_history`** — append-only: `id`, `token_ca` (fk), `ts`, `conviction` (double), `sub_scores` (jsonb), `availability` (jsonb), `completeness` (jsonb), `gates` (jsonb), `market_multiplier` (double), `config_version` (fk). Indexed on `(token_ca, ts)` for momentum/history.
- **`tokens`** gains: `narrative_note` (text, nullable), `narrative_score` (double, nullable) — the manual stage-2 inputs. (`watchlist` already exists from M0.)

Migration generated via drizzle-kit; applied by the user (Docker).

---

## 3. Scorer job (worker)

`packages/core/src/scoring/score.ts` (pure engine) + `apps/workers/src/jobs/scorer.ts`:

- `runScoringOnce(cas, config)` — for each CA: read the latest snapshot + latest safety + token narrative override, call the pure `score(...)`, append a `score_history` row. Counts `{ scored, gatedZero, errors }`, per-CA try/catch (M0 resilience pattern).
- Wired into the orchestrator **after** enrichment, on its own interval (config loaded once per cycle).
- Config loaded via a `packages/core/src/scoring/config.ts` loader (`getActiveConfig()` reads the active `config_versions` row, cached).

---

## 4. Web app — `apps/web` (Next.js App Router)

Reads **only its own API routes**, which read Postgres. Never calls external APIs (spec constraint). Dark, dense, delta-first. Auto-refresh 15–30s.

### API routes (all gated by auth middleware except login)

- `POST /api/auth/login` — body `{ password }`; on match to `APP_PASSWORD`, set a signed httpOnly cookie (HMAC via `SESSION_SECRET`). `POST /api/auth/logout` clears it.
- `GET /api/tokens` — ranked list: latest snapshot + latest score + latest safety per token (one row each via `DISTINCT ON`), with query filters (mcap band, age, min liquidity, safety-passed default on, min score). Sorted conviction desc.
- `GET /api/tokens/[ca]` — one token's full file: identity, latest snapshot, full safety check (per-gate value vs threshold), latest score breakdown (sub-scores + availability + completeness), narrative fields, watchlist.
- `POST /api/tokens/[ca]/narrative` — save `{ narrative_note?, narrative_score?, watchlist? }`.

### Pages

- **Scanner dashboard `/`** — virtualized sortable table (TanStack Table + Virtual). Columns: token (name/CA/age), conviction, per-sub-score, **completeness badge**, mcap, liquidity, vol/mcap, safety status, freshness ("as of Ns ago", stale flagged >2× poll interval). Default sort conviction desc; secondary sorts. Filters per above. Row → detail. A separate **"Failed safety"** view lists gated tokens with reasons (never hidden).
- **Token detail `/token/[ca]`** — identity + copy-CA + out-links (DEX Screener, GMGN, Solscan). Expandable **7-stage checklist** showing pass/warn/fail per rule with value vs threshold. Score breakdown with completeness. Smart-money + charts sections rendered as labeled **"coming in M2 / M3"** placeholders. Manual **narrative note + score override** + **watchlist toggle** (posts to the narrative route).
- Global persistent disclaimer: *research signals, not financial advice*.

### Auth

Login page at `/login`; middleware redirects unauthenticated page requests there and returns 401 on API routes. Cookie is httpOnly, `SameSite=Lax`, signed with `SESSION_SECRET`. No user table, no registration.

---

## 5. Testing

- **Pure scoring engine** (crown jewel): unit tests via TDD — renormalization over available weights, completeness counting, narrative available-only-when-rated, gate-fail → 0, clamp, config-version pinning, marketMultiplier=1.
- **Config loader** — unit test active-row selection + caching.
- **Scorer job** — adapter/DB-injected unit test (M0 pattern), counts correct.
- **API routes** — integration tests against ephemeral Postgres (filters, auth gating, narrative write-back).
- **Auth** — unit test cookie sign/verify; integration test middleware gate (401/redirect).
- **Dashboard/detail** — component/render smoke tests (no charts in M1).

Unit tests run in-agent; integration/DB tests + the live UI need Docker (deferred to user, per M0 pattern). `npm test` stays unit-only; `npm run test:integration` for DB.

---

## 6. M1 build order (implementation plan will expand each)

1. DB: `config_versions` + `score_history` tables + `tokens` narrative columns + migration + seed `v1` config.
2. Pure config loader + pure scoring engine (`score.ts`) — TDD.
3. Scorer job + orchestrator wiring.
4. `apps/web` scaffold (Next.js + Tailwind + auth middleware + login).
5. API routes (tokens list, token detail, narrative write, auth).
6. Scanner dashboard (virtualized table + filters + freshness/completeness + failed-safety view).
7. Token detail page (7-stage checklist + score breakdown + narrative/watchlist + M2/M3 placeholders).

---

## 7. Explicitly deferred (unchanged from spec §10)

- Time-series charts + divergence hero chart → M3.
- On-chain/whales + community sub-scores → M2 / later.
- Market-context multiplier feed → M3-ish.
- Alerts, wallet watch, journal → M2 / M4.
- Rate-limiter wiring into live calls, `job_state`-durable scheduling, auto new-pairs discovery → carried from M0 deferrals.
