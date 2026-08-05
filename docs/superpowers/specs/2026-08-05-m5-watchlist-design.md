# M5 Design — Watchlist: Star Toggle, Dedicated Page, Since-★ Multiple

**Status:** Approved design
**Date:** 2026-08-05 · **Branch:** `m5-watchlist`, from `main`.
**Why:** the `tokens.watchlist` flag already drives background priority (refresh/sampler/GMGN/accum targets) but has no real UX — no way to see the list, no one-click toggle, no performance tracking. M5 adds the experience plus the "called it" metric: price multiple since starring.

## 1. Baseline-capturing star semantics

- Migration 0013: `tokens.watchlisted_at` (timestamptz, nullable) + `tokens.watch_price_usd` (doublePrecision, nullable).
- `setWatchlist(ca, on: boolean)` (repo, single statement each way):
  - **on:** `watchlist = true, watchlisted_at = now(), watch_price_usd = (SELECT price_usd FROM token_snapshots WHERE token_ca = ca ORDER BY ts DESC, id DESC LIMIT 1)` — baseline may be null (no snapshot/price yet); that is honest and renders `—` until re-starred later.
  - **off:** `watchlist = false, watchlisted_at = NULL, watch_price_usd = NULL` — re-starring starts a fresh baseline.
- ALL watchlist mutations route through `setWatchlist` — including the existing detail-page checkbox (its narrative-save endpoint currently writes the boolean directly; it must switch to `setWatchlist` when the value CHANGES, and must not touch the baseline when the checkbox value is unchanged in a note-only save).

## 2. Star toggle on dashboard rows

- ☆/★ button inside the Token cell (before the avatar — NO grid change), all three tabs. `e.preventDefault/stopPropagation` like CopyCA (rows are links). ★ amber when watchlisted, ☆ neutral hover otherwise.
- Click → `POST /api/tokens/[ca]/watch` (star) / `DELETE` (unstar) → then trigger the poll's `refresh()` for authoritative state (no local optimistic bookkeeping beyond the immediate icon flip).
- `ApiRow` gains `watchlist: boolean` (DashboardRow already carries it), `watchlistedAt: string | null`, `watchPriceUsd: number | null`.

## 3. `/watchlist` page

- Own route + nav link between Wallets and Alerts. Server component shell + client `WatchlistTable`.
- Data: `GET /api/watchlist` → `watchlistRows()` (BASE, `WHERE t.watchlist = true`, ORDER BY `watchlisted_at DESC NULLS LAST`, LIMIT 500 — uncapped by conviction) with the same enrichment as `/api/tokens` (quality attached + criteria stripped, sparklines) — extract the shared enrichment into a helper used by both routes rather than duplicating it.
- Poll: 20s cadence client-side (lightweight hook; no filters/deltas needed).
- Columns (own GRID in `WatchlistTable`): ★ (unstar), Token, **Since ★**, 24h spark, Conviction, MCap, Liq, Vol/MC, ATH, Accum, Q, Age, As of. Rows link to token detail like the dashboard.
- Empty state: "Nothing starred yet — hit ☆ on any row to start tracking it here."

## 4. Since-★ multiple

- `sinceStarPill(watchPriceUsd, currentPriceUsd)` pure: either null ⇒ `{ label: '—', tone: 'none' }`; else `ratio = current / baseline`; label `ratio ≥ 10 ? Math.round(ratio) + 'x' : ratio.toFixed(1) + 'x'`; tone: `ratio ≥ 1.5` emerald · `ratio < 0.9` red · else neutral. Beneath the pill: muted `★ 3d ago` age from `watchlistedAt`.
- Multiple is PRICE-based (user's spec: "price changing 7x").

## 5. Non-goals (v1)

Watchlist-specific alerts (existing safety_break alert already covers watchlisted tokens; more later); notes inline on rows; multiple-based sorting; baseline re-capture without unstar/restar; multi-watchlist groups.

## 6. Testing

Repo integration (baseline capture from latest snapshot incl. null-price case, unstar clears, re-star re-baselines, watchlistRows order + uncapped inclusion of a zero-conviction token); route param/mutation tests via typecheck+build (thin, established convention); `sinceStarPill` unit (ratios 7.2→"7.2x", 12→"12x", 0.4 red, 1.1 neutral, 1.5 emerald inclusive, nulls); narrative-save regression (checkbox change routes through setWatchlist; note-only save preserves baseline); live browser pass (star a row, see it on /watchlist with pill, unstar).

## 7. Tasks (3)

1. Migration 0013 + `setWatchlist` + `watchlistRows` + narrative-save rewire + integration tests.
2. Watch API endpoints + shared route-enrichment helper + star toggle on dashboard rows.
3. `/watchlist` page + `WatchlistTable` + `sinceStarPill` + nav link + README/docs.
