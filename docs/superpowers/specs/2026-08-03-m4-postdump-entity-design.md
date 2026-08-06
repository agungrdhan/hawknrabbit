# M4 Design — Scanner Entities: Early Stage & Post-Dump Tabs

**Status:** Approved design
**Date:** 2026-08-03 · **Branch:** `m4-postdump-entity`, from `main`.
**Source of truth:** the user's Post-Dump criteria list (2026-08-03), interpreted in §3. The dashboard splits into two entities — **Early Stage** (the existing M3.5 quality engine, renamed) and **Post-Dump** (new: coins that pumped, dumped 90–95%, and show bottoming structure) — plus **All**.
**Dependencies:** extends the existing GMGN adapter (still capture-blocked — new fields degrade to `unchecked` identically); everything else computes from our own recorded history.

## 1. Tabs

- FilterBar's `View` select becomes a **tab bar**: `Early Stage | Post-Dump | All` (default Early Stage). Tab choice persists in the URL query (`?view=`), like other filters serialize.
- `Filters.view: 'earlystage' | 'postdump' | 'all'`. API `/api/tokens?view=`: `earlystage` = today's `quality` behavior (and `quality` remains accepted as an alias — old URLs keep working); `postdump` = drop rows whose post-dump verdict is `fail`, keep `pass`+`unchecked`, attach `postDump` to rows; `all` = attach both verdicts, drop nothing. Absent = `earlystage`.
- Existing composition (accum filter, safety/mcap/liq/age post-filters, sparklines-after-view-filter) unchanged.

## 2. GMGN adapter growth (same capture protocol, same honesty)

`GmgnTokenStats` gains five nullable fields: `devPct`, `snipersPct`, `rugPct` (dev's historical rug ratio, %), `totalFeesSol`, `athMcap` (USD). Candidate-chain parsing like the existing fields (exact names resolved by the pending browser capture — `thinking-source/gmgn-capture/`); missing ⇒ null, never 0. `wallet_stats` gains five nullable columns (migration 0010: `dev_pct`, `snipers_pct`, `rug_pct`, `total_fees_sol`, `ath_mcap`). Rides the existing `gmgn-stats` tier — no new fetches, cadence, or circuit changes. `GmgnStatsRow` mirrors the five fields.

## 3. The criteria (config v5 `postdump` block, all thresholds configurable)

| # | Criterion | Rule (comparisons exactly as stated: `<`/`>` strict, the drawdown band inclusive) | Source | Null/insufficient ⇒ |
|---|---|---|---|---|
| 1 | ATH mcap | > $750_000 | GMGN `athMcap` ?? observed ATH (max recorded mcap, full retention) — detail says which | unchecked only if BOTH null |
| 2 | Drawdown from ATH | ≥ 90% AND ≤ 95% (band, inclusive) — `1 − currentMcap/athRef` | same athRef as #1 + latest snapshot | unchecked |
| 3 | Top-10 holders | < 20% | GMGN `topHoldersPct` | unchecked |
| 4 | Dev holding | = 0% (exact: ≤ 0) | GMGN `devPct` | unchecked |
| 5 | Insiders | = 0% (exact: ≤ 0) | GMGN `insidersPct` | unchecked |
| 6 | Snipers | < 45% | GMGN `snipersPct` | unchecked |
| 7 | Holders | > 850 | GMGN `holders` ?? Birdeye `holder_samples` | unchecked |
| 8 | Dev rug history | < 50% | GMGN `rugPct` | unchecked |
| 9 | Phishing | < 25% | GMGN `phishingPct` | unchecked |
| 10 | Bundler | < 25% | GMGN `bundlerPct` | unchecked |
| 11 | Total fees | > 50 SOL | GMGN `totalFeesSol` | unchecked |
| 12 | Liquidity | > $20_000 | latest snapshot | violated (market-strict) |
| 13 | Volume 2d | > $70_000 — `volume24h(now) + volume24h(−24h)` from history | snapshots | violated if NO current volume; unchecked if only the −24h point is missing |
| 14 | Higher low (48h) | rising sequence of local price minima over the last 48h (hourly buckets) — same algorithm as the accumulation detector's higher-lows check, extracted and shared | snapshots | unchecked (needs ≥ `minPricePoints` hourly buckets, default 12) |
| 15 | MA structure | ≥ 80% of the last 48h's hourly closes above BOTH MA20 and MA50 (20/50-**hour** MAs over hourly bucketed closes) | snapshots | unchecked (needs ≥ 50h of history) |

**Verdict** (same composition as Early Stage): any `violated` ⇒ `fail`; all 15 `met` ⇒ `pass`; else `unchecked`. Two-tier strictness: only #12 (and #13's no-current-volume case) are null-strict — everything else degrades to `unchecked` because it depends on GMGN or on history depth we may not have yet.

Config v5 = v4 + `postdump: { minAthMcap: 750_000, drawdownMinPct: 90, drawdownMaxPct: 95, top10Pct: 20, devPct: 0, insidersPct: 0, snipersPct: 45, minHolders: 850, rugPct: 50, phishingPct: 25, bundlerPct: 25, minTotalFeesSol: 50, minLiquidityUsd: 20_000, minVolume2dUsd: 70_000, maSharePct: 80, maShortH: 20, maLongH: 50, windowH: 48, minPricePoints: 12, higherLowSharePct: 60, detector: { capPerCycle: 100, intervalMin: 10 } }` — seeded active, v1–v4 immutable. (`higherLowSharePct` added post-review, 2026-08-04 — see "Post-review amendments" below.)

## 4. Post-dump detector tier (background — the price math is too heavy for request time)

- **`post_dump_checks`** (migration 0010, append-only, mirrors `accumulation_checks`): id, token_ca, ts default now(), status (`pass|fail|unchecked`), criteria jsonb, ath_ref jsonb (`{source:'gmgn'|'observed', mcap}`), window_h int; index (token_ca, ts); retention 14d.
- **Targets** (`postDumpTargets(cap=100)`): SQL prefilter keeps full evaluation cheap — active universe (snapshot <48h) with latest `liquidity_usd > minLiquidityUsd` AND observed max mcap (full retention) `> minAthMcap × 0.5` (loose pre-gate; the engine applies the real threshold) — ordered least-recently-checked first (max post_dump_checks.ts ASC NULLS FIRST). Expected tens per cycle.
- **Tier** (10min, after accum detector, before alerts): per CA — build `PostDumpSeries` (48h hourly price/mcap buckets + current snapshot + observed ATH + latest/prev wallet_stats + birdeye holders) via one query module, run pure `evaluatePostDump`, insert check. Per-CA try/catch; `{checked, passed, errors}` log.
- **Pure engine** `evaluatePostDump(input, cfg) → PostDumpResult` (`packages/core/src/scoring/postdump.ts`): shape mirrors `QualityResult` (verdict, criteria record with status+detail, athRef). The higher-lows algorithm moves to a shared helper (`scoring/priceStructure.ts`) consumed by BOTH the accumulation detector and this engine — extraction must not change accum behavior (its tests are the guard).

## 5. Surfacing

- **Dashboard**: lateral `pd` (latest post_dump_checks.status) on `BASE` → `DashboardRow.postDumpStatus`. In the Post-Dump tab the `Q` column renders the post-dump verdict (same ✓/`?`/✗ pill; 🚩s are Early-Stage-only). In `All`, `Q` shows the Early Stage verdict (unchanged today) — post-dump status visible via the detail page.
- **Token detail**: "Post-Dump criteria" checklist section (15 rows, actual numbers: drawdown %, MA share %, ATH source+value) below the Early Stage checklist — server-side, from `latestPostDumpCheck(ca)`.
- **Empty state** (Post-Dump tab): "No tokens in the post-dump zone yet. The detector scans for coins down 90–95% from ATH with bottoming structure — candidates appear as the detector cycles (~10min)."

## 6. Non-goals (v1)

Post-dump alerts; feeding verdicts into conviction; per-tab column layouts (same 17 columns everywhere); OHLC candles (hourly bucket averages stand in for closes — documented proxy); Early Stage rename beyond labels (engine/table/config names stay `quality`).

## 7. Testing

- Engine TDD: band boundaries (drawdown exactly 90 = met, exactly 95 = met, 89.9/95.1 = violated), zero-exactness (dev 0 met / 0.1 violated), MA insufficient history ⇒ unchecked, higher-low delegation, verdict composition, athRef fallback order (gmgn first, observed second, both-null unchecked).
- `priceStructure` extraction: accumulation detector's full suite must pass UNCHANGED (behavioral guard) + direct unit tests on the shared helper.
- Series/targets queries: live-Postgres integration (hourly bucketing, observed-ATH over retention, prefilter semantics, rotation).
- Route: `view=postdump|earlystage|quality-alias|all` semantics; tab composition with accum/safety filters.
- Live pass: detector logs, browser tab verification; GMGN-dependent criteria showing `unchecked` is the expected degraded state (same acceptance posture as M3.5).

## 8. Tasks (7)

1. GMGN adapter fields + wallet_stats columns + `GmgnStatsRow` (migration 0010 shared with post_dump_checks).
2. `priceStructure.ts` extraction (higher-lows shared helper; accum suite green unchanged) + hourly-bucket/observed-ATH series query module.
3. Pure `evaluatePostDump` + config v5 (TDD-heavy).
4. `post_dump_checks` repo + `postDumpTargets` + detector job + orchestrator tier.
5. Queries/API: `pd` lateral + `view=postdump` + alias handling.
6. UI: tab bar (replacing View select) + Q-column per-tab semantics + empty state.
7. Token-detail Post-Dump checklist + README/docs + polish.

## Post-review amendments (2026-08-04, user-ratified)

Whole-branch review of the M4 branch surfaced four findings against the live 36-token universe and the surrounding surface area. Two carry user-ratified semantic changes (C1, I2); two are honesty/correctness fixes (I3, I4). Recorded here as the spec's source of truth going forward — the sections above describe the original v1 design and are otherwise unchanged.

- **higherLow is a "mostly rising lows" SHARE, not an all-minima-strictly-rising veto.** The original all-minima-strictly-rising check passed 0/36 live tokens — too strict for a dynamic price series where a single dip in an otherwise-rising minima sequence shouldn't zero out the whole criterion. `risingLowsSharePct(prices)` (`packages/core/src/scoring/priceStructure.ts`) computes the % of consecutive local-minima pairs that rise; `< 2` minima ⇒ `null` (unchecked), same insufficient-data convention as `maStructureShare`. New config field `PostDumpConfig.higherLowSharePct` (default 60) is the pass bar, inclusive (`>=`). `hasHigherLows`/`hasLowerLows` are untouched — the accumulation detector still uses `hasHigherLows` as its own (still-strict) veto, and its test suite is the guard that extraction/reuse didn't change accum behavior.
- **Post-Dump tab is an uncapped candidate list, not a filter.** `postDumpDashboardRows()` (`packages/core/src/queries/dashboard.ts`) mirrors `accumDashboardRows`: every active-universe token whose latest post-dump status is `pass` or `unchecked` (fail excluded outright), uncapped by the top-200-by-conviction window, `pass` sorted before `unchecked`, ties broken by conviction. Same rationale as accum — post-dump candidates (deep drawdown, thin recent history) are by definition low-conviction and the top-200 window would hide them entirely. The API route's row source is `accum-mode ? accumDashboardRows(...) : view === 'postdump' ? postDumpDashboardRows() : dashboardRows(...)`; the postdump view filter tightens from a fail-exclusion to a `pass`/`unchecked` allowlist (redundant against the new row source, still meaningful when accum mode supplies the rows).
- **Observed ATH gets a monotonic high-water column.** `tokens.ath_mcap_observed` (migration 0011, NOT yet applied as of this writing) is maintained by `insertSnapshot` on every non-null-mcap snapshot (`GREATEST(COALESCE(ath_mcap_observed, 0), mcap)`) and survives the 14d `token_snapshots` retention sweep that the old `max(token_snapshots.mcap)` scan alone did not. `postDumpSeries`'s `observedAthMcap` is now `GREATEST(high-water column, full-retention snapshot max)`, null-safe on either side. Until every tracked token has had time to backfill the column, "observed" should read as "at least a ≤14d observed high," not an unconditional true ATH — the dashboard docs, README, and checklist footer copy were corrected to say so instead of overclaiming "true ATH" / "max mcap ever observed".
- **Window-span honesty for sample-counted criteria.** Hourly buckets omit gap hours (no snapshot that hour), so the last `windowH` PRICE SAMPLES used by `higherLow`/`maStructure` don't necessarily span `windowH` wall-clock hours. `PostDumpSeriesData` gains `bucketIndices: number[]` (parallel to `hourlyPrices`, the raw hour-index per sample) so the engine can compute the real span of the same trailing slice it already uses for both criteria; detail strings now read `over last N samples (~Xh)` instead of implicitly claiming N literal hours.

### Amendment (2026-08-06, user-directed): drawdown band 90–95% → 80–85%
Criterion #2's band becomes ≥80% AND ≤85% (inclusive). Implemented as config **v6** (v5 immutable/inactive per versioning discipline): `drawdownMinPct: 80`, `drawdownMaxPct: 85`. All UI copies of the band (AthCell zone pill, PostDumpChecklist label, Post-Dump empty state, README) move with it.

### Amendment (2026-08-06, user-directed): zone-watch state on the Post-Dump tab
In-band-but-no-structure tokens surface instead of hiding. **Definition (strict):** latest check `status = 'fail'` AND `criteria.drawdown.status = 'met'` AND every violated criterion ∈ {higherLow, maStructure} — i.e. the ONLY thing missing is bottoming structure; any other violation (ath size, liquidity, volume, GMGN caps) keeps the token hidden. Derived at query time from the stored criteria jsonb (engine verdicts stay pass/fail/unchecked). Surfacing: `postDumpDashboardRows` includes zone-watch rows ORDERED last (pass > unchecked > zone-watch); the tab renders them at reduced opacity with a neutral "no floor yet" tag in place of the Q badge; the empty state shows only when even zone-watch is empty. `DashboardRow/ApiRow.postDumpZoneWatch: boolean`.

### Amendment (2026-08-06, user-ratified): Post-Dump tab defaults Safety to All
Post-dump candidates are near-always hard-failed by the generic conviction gates (concentration rises after a dump) — the tab's own 15 criteria are the safety lens for this tab, not the shared Safety filter. Switching the tab bar's view INTO `postdump` auto-sets Safety to `all`; switching AWAY resets it to the default `notfailed`. The auto-set only fires at the moment of tab switch (`FilterBar.tsx`'s tab `onClick`, via the pure `viewTabPatch` helper in `lib/filters.ts`) — a manual Safety change made afterwards, in either state, is left alone.
