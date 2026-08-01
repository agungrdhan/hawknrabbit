# M3 Design — Accum Filter + History Charts

**Status:** Approved design
**Date:** 2026-08-01 · **Branch:** `m3-accum-filter-charts`, from `main`.
**Source of truth:** PRD §4.2 + §9 M3 ("History views: time-series charts, score momentum, divergence hero chart — divergence visible for at least one real token"). All series come from our own DB — that history is the product's edge.
**New dependency:** `recharts` (web app only, detail page only, lazy-loaded).

## 1. Accum filter (dashboard) — server-side

The dashboard window is top-200-by-conviction, but accumulating tokens are usually *low-attention* tokens outside that window — exactly what the detection rules hunt. A client-side filter would silently hide real signals, so the filter is server-side:

- `Filters` gains `accumMin: 'any' | 'watch' | 'accumulation' | 'high_confidence'` (default `'any'`), rendered as a `Accum ≥` select chip in `FilterBar`, persisted in the URL like existing filters.
- `/api/tokens` gains `?accum=<accumMin>`; when ≠ `any`, `dashboardRows` switches to accum mode: return **every** active-universe token whose latest `accumulation_checks.status` ranks ≥ the threshold (rank: watch=1 < accumulation=2 < high_confidence=3), ordered by rank DESC then conviction DESC, ignoring the top-200 cap (the detector band naturally bounds this to tens of rows).
- All other filters (safety, mcap, liq, age, score) still apply on top. Existing no-filter path is byte-identical (regression guard).

## 2. Series API

`GET /api/token/[ca]/series?hours=24|168|336` (whitelist; anything else → 400). Response:

```ts
type SeriesPoint = [tsMs: number, value: number];
interface SeriesResponse {
  hours: number;
  price: SeriesPoint[];        // token_snapshots.price_usd
  liquidity: SeriesPoint[];    // token_snapshots.liquidity_usd
  volume: SeriesPoint[];       // token_snapshots.volume_24h (rolling counter — labeled as such in UI)
  holders: SeriesPoint[];      // holder_samples.holders
  conviction: SeriesPoint[];   // score_history.conviction
  smartInflow: SeriesPoint[];  // cumulative sum of tracked-wallet net SOL (buy − sell) over the window
}
```

- **Bucketing in SQL** (`packages/core/src/queries/series.ts`, `tokenSeries(ca, hours)`): fixed `BUCKETS = 300` per window; bucket width = `hours*3600/300` s; `avg()` per bucket, bucket midpoint as ts; empty buckets omitted (no interpolation). `smartInflow` is a cumulative `sum() OVER (ORDER BY bucket)` of per-bucket net SOL, starting at 0 at window start.
- Missing data ⇒ empty array for that series — never guessed. Unknown CA ⇒ all-empty 200 (page already 404s unknown tokens).
- Payload ≤ ~30KB worst case (6 series × ≤300 points).

## 3. Token detail charts (Recharts)

New client component `TokenCharts` (`apps/web/src/components/charts/`), mounted on the detail page between the Accumulation section and BubblemapsEmbed, lazy-loaded (`next/dynamic`, `ssr: false`) so recharts never enters the first paint or any other route's bundle.

- **Hero divergence chart** (~260px): price line (left axis) + holders line (right axis) + cumulative smartInflow area (second right axis, hidden axis line), shared crosshair/tooltip. Header shows current accum status pill + "divergence = holders/inflow up while price flat". Empty-series legend entries render greyed with "no data yet".
- **Score history** (~140px): conviction line, 0–100 domain fixed.
- **Liquidity + volume** (~140px): liquidity line + volume bars (volume labeled "24h rolling").
- Shared `hours` toggle (24h / 7d / 14d) above the charts — one fetch per change, `useState` + simple fetch hook with loading skeleton + error retry line. Dark theme via CSS-variable-free explicit colors matching the existing neutral/emerald palette. All time labels local.

## 4. Dashboard sparklines

- `/api/tokens` rows gain `spark: number[]` (≤30 points) + `sparkDir: 'up' | 'down' | 'flat'`: 24h price bucketed to 30 slots, one grouped query for the whole returned CA set (`sparklines(cas)` in `queries/series.ts`), joined in the route handler (not a per-row lateral — one round trip).
- `Sparkline` component: pure inline SVG polyline, fixed 64×20 viewBox, stroke emerald/red/neutral by `sparkDir`, no axes/tooltip, memoized; rendered in a new narrow grid column between Token and Conviction (GRID 14 → 15 — headers, rows, and template updated together via the single constant).
- Poll cost guard: the sparkline query must be a single statement bounded by `(token_ca, ts)` index scans; if the 20s poll's p95 grows past ~500ms server-side, drop spark resolution to 15 points before any other remedy (documented knob).

## 5. Non-goals (v1)

Candlestick/OHLC charts (snapshots aren't trades); chart-driven alerts (detector owns signals); annotations/drawing; CSV export; retention beyond the existing 14d (charts show what retention keeps); live-streaming chart updates on the detail page (refetch on timeframe change is enough).

## 6. Testing

- `tokenSeries`/`sparklines`: integration tests on live Postgres — bucketing math (count ≤ 300, midpoints inside window), empty series, single-point series, window edges, cumulative smartInflow correctness (buy 2 SOL + sell 0.5 SOL ⇒ final 1.5), unknown CA all-empty.
- Accum-mode `dashboardRows`: integration tests — rank threshold inclusion/exclusion, out-of-top-200 token included when flagged, other filters still compose, `any` path unchanged.
- `Sparkline` path builder + filter serialization: unit tests. Charts: live browser verification (all three charts, timeframe toggle, empty-data token, dark theme).

## 7. Tasks (7)

1. Series queries: `tokenSeries` + `sparklines` (+ integration tests).
2. Series API route + validation.
3. Accum filter: query accum mode + API param + FilterBar chip + URL state.
4. `TokenCharts` hero divergence chart (recharts dep, lazy mount, hours toggle, fetch hook).
5. Score + liquidity/volume charts (complete `TokenCharts`).
6. Dashboard sparklines: API payload + `Sparkline` component + GRID 15.
7. Polish pass: loading/empty/error states, poll-cost check, README/docs.
