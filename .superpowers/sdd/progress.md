# M0 Pipeline Spike — Progress Ledger

Branch: m0-pipeline-spike
Base commit: 670143ee7b6c14351f83abbb9e76c294c61a3429
Plan: docs/superpowers/plans/2026-07-30-m0-pipeline-spike.md

## Environment
- npm registry: reachable (unit tests runnable in-agent)
- Docker: NOT available in-agent -> integration/live steps deferred to user
- Helius key: not set -> live steps deferred to user

## Tasks
(not started)

Task 1: complete (commits c7446f9..8a10323, review clean)
  Minor (defer to final review): report-1 explanation misattributes why tsc -b passes (harmless); root scripts forward-declare files created in later tasks (expected).

Task 2: complete (commits 8a10323..6003d25, review clean)
  Minor (defer to final review): unused `beforeEach` import in env.test.ts (from plan sample).
  USER-RUN DEFERRED: Task 2 Step 7 — `docker compose up -d` + confirm scanner-pg healthy (needs Docker).

Task 3: complete (commits 6003d25..97110b4, review Needs-fixes -> fixed & verified)
  Fixed (Important): default `npm test` split from integration tests (vitest.config exclude + vitest.integration.config.ts + test:integration script). Verified green in-agent.
  Fixed (Minor): removed unused uniqueIndex import.
  Minor (defer to final review): packages/core/tsconfig.json rootDir removed -> dist/ layout nests under dist/src (currently inert; exports point at source, dist gitignored). Revisit if apps/workers consumes core via dist.
  USER-RUN DEFERRED: Task 3 — `npm run db:migrate` (apply migration) + `npm run test:integration` for schema.integration.test.ts (needs Postgres up).

Task 4: complete (commits 97110b4..2542668, review clean)
  Note: implementer's `git add -A` swept controller's plan/ledger edits into the task commit (harmless). Going forward controller commits bookkeeping before dispatch.

Task 5: complete (commits 639a0f6..75e1e90, review clean after fix)
  Fixed (Important): supplyConcentration gate now guards null/NaN/<0/>100 -> 'unknown' (fail-safe). +3 tests (11 gate tests total). Plan updated to match.
  Minor (defer to final review): failReason casing 'LP...' vs lowercase others; failReasons not emitted for 'unknown' gates (by design, consumers check `complete`/gates.*).

Task 6: complete (commits ac6acc6..b9982e9, review clean)
  Minor (defer to final review): bucket tests don't cover negative-elapsed clamp (Math.max(0,...)) nor default cost=1 nor cost>capacity/fractional refill. Code correct by inspection; consider adding a regression test for the clock-rollback clamp at final review.

Task 7: complete (commits 937cefa..68ef18d, review clean)
  Minor (defer to final review): parseTokenPairs should Array.isArray-guard body.pairs (public export; caller's try/catch covers it today); num() uses lenient parseFloat; deepest-liquidity reduce untested with 2+ solana pairs. Consider hardening at final review.

Task 8: complete (commits 3c56779..5e118f0, review clean after fix)
  Fixed (Important x2): extracted pure deriveUiSupply (exported) used by fetch(); cohered helius-asset fixture (supply 1e12 -> uiSupply 1,000,000) with largest fixture (20%); added deriveUiSupply tests + end-to-end coherence test + absent-authority-key->unknown test. 11 helius tests. Plan updated.
  Clarification: absent authority key -> 'unknown' (fail-safe) is intended; my constraint paraphrase to reviewer was imprecise. Code was already safe.

Task 9: complete (commits 9c405a0..98c0df4, review clean)
  Minor (defer to final review): `body as object` loose cast in storeRaw; pruneRawResponses not wired yet (Task 12 orchestrator wires it); integration test shares one ca sequentially.
  USER-RUN DEFERRED: Task 9 — `npm run test:integration` for snapshots.integration.test.ts (needs Postgres up + migrations applied).

Task 10: complete (commits fae7cea..ab56bc1, review clean)
  Adjudicated (plan-mandated, accepted for M0): `as unknown as any[]` cast on raw SQL rows (Important, but inherent to raw DISTINCT ON; integration test is the guard); failed/passed each call latestSafetyByToken (double query if both needed); no passedSafetyList test. Revisit in M1 dashboard work.
  USER-RUN DEFERRED: Task 10 — `npm run test:integration` for tokens.integration.test.ts (needs Postgres).

Task 11: complete (commits c1db924..0d9b68c, review clean after fix)
  Fixed (Important): per-CA try/catch in runDiscoveryOnce/runEnrichmentOnce so one bad write doesn't abort the batch; enrichment now returns {processed,gatedFail,errors}; added enrichment.test.ts exercising the real gate engine. Plan updated.
  USER-RUN DEFERRED: Task 11 Step 6 live smoke — `DISCOVERY_SEED_CAS=... npm run discovery` / `npm run enrichment` (needs Postgres + HELIUS_API_KEY).

Task 12: complete (commits 644f09d..0bac8b4, review clean)
  Minor (defer to final review): tick() uses one shared try/catch for all 3 tiers (a throw in one delays others by one 5s tick); computeNextRun ignores lastRun (now+interval -> schedule drift on delayed ticks, plan-mandated); tick() runtime wiring untested (helpers tested; e2e deferred).

=== ALL 12 M0 TASKS COMPLETE. Next: final whole-branch review, then finishing-a-development-branch. ===

=== FINAL WHOLE-BRANCH REVIEW (opus): verdict "With fixes" ===
Fixed 3 Important cross-cutting findings (commit dbb1fc6):
  1. raw_responses now stores real API bodies (adapters return {..,raw}; jobs persist r.data.raw).
  2. enrichment counts adapter 'error' results (was silent continue).
  3. ensureTokenExists() (insert onConflictDoNothing) before insertSafety -> enrichment FK-safe standalone.
6 known Minors all triaged DEFER-TO-M1 (tsconfig dist nesting; raw-SQL any-cast/double-query/passedSafetyList test; rate limiter unwired + clamp test; parseTokenPairs array guard + num() leniency; orchestrator shared try/catch + lastRun drift + tick untested; storeRaw body cast now moot).
Final state: 12/12 tasks complete, 43/43 unit tests green, tsc -b clean. Ready to merge pending user's DB/Helius integration+live runs.

========================================
# M1 — Score + Dashboard — Progress Ledger
Branch: m1-score-dashboard (stacked on m0-pipeline-spike)
M1 base commit: fe1982e3f18d92443d38eaeb78bce9758d13cb3d
Plan: docs/superpowers/plans/2026-07-30-m1-score-dashboard.md
Env: no Docker / no Next-server / no Helius -> integration tests, live app, db:migrate/seed deferred to user.
Pre-flight scan: clean. Known plan-mandated items to watch (adjudicate, not block): raw-SQL any[] casts in dashboard queries (M0 precedent); config.ts gains DB import in Task 4 (couples pure config to db/client, import-only, acceptable).
## M1 Tasks
(not started)

M1 Task 1: complete (commits 38f853f..d8b48a8, review clean)
  USER-RUN DEFERRED: npm run db:migrate to apply 0001_absurd_korath.sql.

M1 Task 2: complete (commits a9b5680..edb1997, review clean after fix)
  Fixed (Important): added boundary + invariant coverage over shipped DEFAULT_V1_CONFIG tier/age data (9 config tests). Plan updated.
  Minor (defer): config version:string not literal-typed; tierScore/ageScore 0-fallthrough unreached by shipped config.

M1 Task 3: complete (commits 5a699f3..1f7a5a0, review clean after fix)
  Fixed (Important x2): added marketMultiplier>1 (clamp) + <1 tests, partial scanScore (1-2 of 3 components), and zero-value-available-subscore test. 15 score tests. Plan updated. Multiplier math confirmed correct (no engine bug).

M1 Task 4: complete (commits b3e321f..b1d9d91, review clean)
  Minor (defer to final review): getActiveConfig caches fallback (pins to default if called before seed — matches seed-then-start design); weightsThresholds jsonb untyped (could .$type<ScoringConfig>()); version duplicated in blob.
  USER-RUN DEFERRED: Task 4 — npm run db:seed (after migrate) + npm run test:integration for config.integration.test.ts.

M1 Task 5: complete (commits f8c761f..777291d, review clean)
  Minor (defer to final review): LATERAL ORDER BY ts DESC has no id tie-break (codebase convention); mapRow redundantly re-wraps Dates (harmless); any[] cast (plan-mandated, driver-correct).
  USER-RUN DEFERRED: Task 5 — npm run test:integration for dashboard.integration.test.ts.

M1 Task 6: complete (commits 866b049..562489c, review Needs-fixes -> fixed & verified)
  Fixed (Important): scoringInput coalesces missing safety row to 'unknown' gates (was persisting nulls into score_history.gates for fresh tokens scored before first enrichment); scorer derives `complete` instead of hardcoding false; added NOSAFETY test. Plan updated.
  Minor (defer to final review): scorer hand-builds GateResult shape (could share a normalization helper with gates.ts).
  USER-RUN DEFERRED: live orchestrator run now also writes score_history (after migrate+seed).
  === PART A (scoring backend) COMPLETE — 69/69 unit tests ===

M1 Task 7: complete (commits e3c1e83..a4c317d, review clean after fixes)
  Fixed (security): next 15.1.0 -> 15.5.22 (GHSA-f82v-jwr5-mffw middleware auth bypass + advisories cleared).
  Fixed (Important): middleware fails CLOSED on missing SESSION_SECRET (empty-key HMAC cookie was forgeable — reviewer precomputed it); timing-safe password compare via safeEqual; +2 session tests (6 total). Plan updated.
  Note: next build fully succeeds in-agent (no DB needed at build time).
  USER-RUN DEFERRED: set APP_PASSWORD/SESSION_SECRET in .env; live login via npm run dev:web.

M1 Task 8: complete (commits e1cb13e..8615079, review clean after fix)
  Fixed (Important): narrative POST validates body — score must be number in [0,100] or null (feeds scoring engine), note string|null, watchlist boolean; malformed JSON -> 400. Plan updated.
  Deviation (accepted): experimental.extensionAlias in next.config.mjs so webpack resolves @scanner/core's NodeNext .js->.ts specifiers (source-only package); reviewer judged it the right minimal fix.
  Minor (defer to final review): garbage numeric query params (NaN) silently no-op filters (plan-mandated); narrative POST doesn't 404 unknown ca; no try/catch was on req.json (now fixed).
  USER-RUN DEFERRED: narrative.integration.test.ts + live route checks.

M1 Task 9: complete (commits 6a70f26..005e958, review clean)
  Minor (defer to final review): dead safetyOnly state (setter never called — simplify or add third toggle); silent fetch failure (no refresh-failed indicator); <a> per row vs next/link; completeness rendered as text not styled badge. All brief-inherited.
  USER-RUN DEFERRED: live dashboard render/poll check via npm run dev:web.

M1 Task 10: complete (commits 05360dd..4a54087, review clean after fix)
  Fixed (Important): NarrativeForm surfaces save failures (error state) instead of false 'saved' on 400. Plan updated.
  Minor (defer to final review): GateChecklist hardcodes <=25% label (config drift risk — could read DEFAULT_GATE_CONFIG.maxTop10HolderPct); page renders gates from score_history while top10 pct from safety_checks (<=2min transient skew, Task 5 query-shape design); notFound() without return (stylistic).

=== ALL 10 M1 TASKS COMPLETE — 75/75 unit tests, both typechecks clean, next build green. Next: final whole-branch review. ===

=== M1 FINAL WHOLE-BRANCH REVIEW (opus): verdict "With fixes" — all fixed (commit 611305f) ===
Fixed (Critical): default dashboard list was structurally empty (safetyPassed never true in M1). Now: score_history.hard_fail persisted (migration 0002), safety tri-state param (notfailed default/all/passed/failed), dashboard select replaces dead safetyOnly state, unchecked shows neutral gray.
Fixed (Important x5): integration tests serialized + FK-safe config test (restores v1 via seedConfig); apps/web loads repo-root .env via @next/env + .env.example documents APP_PASSWORD/SESSION_SECRET; orchestrator seeds config at startup + root README quickstart; logout 303-redirects to /login; secure cookie only in production (Safari localhost).
Remaining Minors deferred to M2/polish: availability payload unrendered; GET /api/tokens/[ca] unconsumed; score_history retention; typecheck doesn't chain typecheck:web; zero-volume renders em-dash; GateChecklist hardcoded threshold label; gates-vs-safety skew (~10min, fix via hard_fail-driven UI later).
Final state: 10/10 M1 tasks + whole-branch fixes. 75/75 unit tests, both typechecks clean, next build green. M1 DoD satisfied pending user's live run.

========================================
# M1.5 — Delta-First Web Polish — Progress Ledger
Branch: m1.5-web-polish (stacked on m1-score-dashboard)
Base commit: cbb02cf5eac56cbc9da5adb4d7e2a712d502bd62
Plan: docs/superpowers/plans/2026-07-30-m1.5-web-polish.md
Env: no Docker/browser — integration tests + live UI deferred to user; guards = unit tests + both typechecks + next build.
Pre-flight scan: clean. Note: Task 4 plan allows pruning unused flexRender/headers imports (documented deviation latitude).
## M1.5 Tasks
(not started)

M1.5 Task 1: complete (commits 2a36c5b..a27b731, review clean)
  Minor (defer to final review): dashboardRows(NaN) would reach LIMIT NaN (defused at only call site's Number.isFinite guard; matches brief clamp).
  USER-RUN DEFERRED: momentum integration case in dashboard.integration.test.ts.

M1.5 Task 2: complete (commits 0771108..97c2cab, review clean + tests locked)
  Notable: implementer correctly caught that the PLAN's reference diffRows failed its own test 5 (null->value transition); adapted presence gate to raw value comparison. Plan corrected. +3 symmetric regression tests (9 diff tests).
  Minor (defer): numDelta zero-collapse vs changed-gate duplication risk (commented in code).

M1.5 Task 3: complete (commits ba88e41..ef9e5eb, review clean)
  Minor (defer): ApiRow omits narrative/gates fields the API returns (fine for dashboard; Task 4 doesn't render them); minScore input relies on browser sanitization.

M1.5 Task 4: complete (commits 7e46dc9..f3f0814, review clean after fixes)
  Fixed (Important): row object identity preserved in hook for content-unchanged rows -> memo actually skips re-renders at poll boundaries (design §5 promise now real). Fixed (Minor): empty state suppressed while error banner shows. Plan updated.
  Note: rank arrows only rank-coherent under default sort (documented plan tradeoff).

M1.5 Task 5: complete (commits ad5e78c..b18ae97, review clean)
  Minor (defer): Bubblemaps sandbox allow-scripts+allow-same-origin (trusted hardcoded src, plan-mandated); CopyCA compact prop unused (reserved for row usage).

=== ALL 5 M1.5 TASKS COMPLETE — 88/88 unit tests, both typechecks clean, build green. Next: final whole-branch review. ===

=== M1.5 FINAL WHOLE-BRANCH REVIEW (opus): verdict "With fixes" — all fixed (commit 6aa3657) ===
Fixed (Important x2): 15s clock tick drives now (memo comparator includes it; "As of" cells + error banner now advance — freshness honesty restored for dead-pipeline case); momentum integration test uses relative timestamps + sign assertion (was guaranteed to fail on deferred run).
Decision (#3): post-LIMIT filter truncation accepted for M1.5; FilterBar label made honest ("showing X of top-200 window · N tracked"); SQL filter-pushdown logged as M2 item.
Fixed (Minor x3): Bubblemaps open-in fallback link; CopyCA try/catch + failed state; hidden-tab loading unstick.
Deferred Minors (M2/polish): header label duplication in dead column defs; list-payload projection; toggleSort desc-first on string col; countTokens each poll; limit=1000 unreachable from UI.
Final: 5/5 tasks + whole-branch fixes. 88/88 unit tests, both typechecks, build green.
M2 BACKLOG ITEMS FROM M1.5: SQL filter-pushdown ahead of LIMIT; filtered-count endpoint.

========================================
# M1.6 — Discovery Breadth — Progress Ledger
Branch: m1.6-discovery-breadth (stacked on m1.5-web-polish)
Base: a4e376234721e86d15fd4d30f07b4e20ccc53e55
Plan: docs/superpowers/plans/2026-07-30-m1.6-discovery-breadth.md
Env note: local Homebrew Postgres NOW EXISTS (5432) + orchestrator may be running in background (task br7h75y8s) + dev server on :3000. Agents must NOT stop those or run the orchestrator themselves.
## M1.6 Tasks
(not started)

M1.6 Task 1: complete (commits c458491..b40b4c6, review clean)
  Minor (defer): parseTokenPairs/Multi share ~14 duplicated normalization lines (extract helper later); fetchBatch([]) produces trailing-slash URL (degrades safely to err/empty).
  Note: implementer claimed files "pre-existed" (confusion); controller verified commit contents independently — correct.
  Milestone context: HELIUS_API_KEY now live — enrichment producing real gates (4/5 seed majors hard-fail on concentration, correctly).

M1.6 Task 2: complete (commits 392597b..c07e183, review clean — zero issues)
  Migration 0003 APPLIED to live DB by controller (discovery_source column live).
  USER/CONTROLLER-RUN: provenance integration test runnable now (npm run test:integration).

M1.6 Task 3: complete (commits 13f13ab..c51b06e, review clean)
  Minor (defer to final review): discovery test doesn't falsify just-intaken exclusion (mocked active set never overlaps); orchestrator tick() wiring untestable/untested (entrypoint-nested, predates); justTaken naming; dead ?? 'seed' fallback.
  NOTE: running background orchestrator still executes OLD code — restart after M1.6 completes.

M1.6 Task 4: complete (commits 1d8ffb7..193fe50, review Needs-fixes -> fixed)
  Fixed (Important x2): setFetching(false) guarded by owning-controller identity (no flicker on abort); refresh wrapped in useCallback (referentially stable). Plan updated.
  Minor (defer): FilterBar wrap-earlier squeeze in flex row.

=== ALL 4 M1.6 TASKS COMPLETE — 95/95 tests. Next: whole-branch review, live restart, PR. ===

=== M1.6 FINAL WHOLE-BRANCH REVIEW (opus): verdict "With fixes" — all fixed (commit 30ccbfc) ===
Fixed (Critical): orchestrator tick re-entrancy guard (jobs outlast 5s ticks under firehose).
Fixed (Important x5): parseTokenPairsMulti filters to requested CAs (falsified-provenance/cap-bypass insert bug); per-source feed caps 15/15 (boosts no longer starved); enrichmentTargets(40) staleness-first (Helius quota bounded); pumpfun cap 20->5 + activeRefreshSet stalest-first rotation; dashboardRows scoped to active universe + raw TTL 48h + no batch raw bodies.
Fixed (Minors): wSOL/USDC pumpfun denylist; ensureTokenExists 'unknown' provenance; empty-state text.
LIVE VERIFICATION (controller): firehose running — 1 discovery line/90s (guard holds), intake 1-2/cycle, refresh ~40/cycle, scoring 50/cycle (40 gated), enrichment 39/10min; provenance profile 76/pumpfun 24/boost 22/seed 5; no falsely-intaken majors; raw_responses 23MB; dashboard live with 322 tracked, momentum/pills/refresh-button all working in browser.
Deferred to M2 backlog (reviewer-sized): score_history+token_snapshots retention (~110k/190k rows/day at firehose scale); SQL filter pushdown (now necessity); "newest first" dashboard view; token-bucket wiring; constant errors:5/cycle in discovery = profiled tokens without pools yet (benign, retried; consider negative-cache).
Final: 4/4 tasks + fix wave. 98/98 tests, typechecks, build green.

========================================
# M2 — Wallets, Alerts, Telegram — Progress Ledger
Branch: m2-wallets-alerts (off merged main)
Base: 1c285d4bee09e02e9e757d1077730f71ecf09b9e
Plan: docs/superpowers/plans/2026-07-31-m2-wallets-alerts.md
Env: live Postgres(5432) + firehose orchestrator + dev server RUNNING — agents must not stop them, not run jobs, not apply migrations (controller does). HELIUS key set; TELEGRAM vars NOT set yet (user creates bot — alerter dormant until then).
## M2 Tasks
(not started)

M2 Task 1: complete (commits 2ce4001..85baee7, review clean — zero issues)
  Migration 0004 APPLIED to live DB by controller (wallets/wallet_events/alerts tables live). Retention sweep active on next hourly prune tick.

M2 Task 2: complete (commits 4f80075..c9da5e3, review clean after fix)
  Fixed (Important, brief-inherited): parser prefers wallet-owned swap leg; skips txs whose legs all belong to others (router misattribution). +fixture cases. Plan updated.
  Minor (defer): Number() precision on huge raw token amounts (informational field; BigInt if cost-basis ever derived from it).

M2 Task 3: complete (commits b9ac6b7..b600ee4, review Needs-fixes -> fixed & LIVE-VERIFIED)
  Fixed (Important): missing upsert/dedupe/active/delete integration coverage added.
  Fixed (PRODUCT BUG, caught by controller live run): ANY(${array}) binding rejected by postgres.js -> parameterized IN list via sql.join. Integration suite 24/24 against live DB.
  Fixed (test bugs): winRate seed math (2/3 correct, query was right); tags [] default.
  Lesson: interface-driven tasks + live DB available -> controller runs integration suite immediately after review.

M2 Task 4: complete (commits 43483ee..7a49377, review clean)
  Minor (defer): walletsPolled/errors overlap on insert-failure (spec-literal; comment if metrics feed a dashboard).

M2 Task 5: complete (commits d5e28d4..7a704ec, review clean)
  Minor (defer): tokenCa interpolated unescaped into Telegram HTML (base58 assumption unenforced — validate at ingestion boundaries someday); FALLBACK/DEFAULT_ALERT_CONFIG duplicated (Task 6 consolidates); stale npm-script comments in job entrypoints.
  Note: implementer proactively ran live integration suite (28/28, incl. new alert query cases).

M2 Task 6: complete (commits 06fb59f..3c632d3, review clean — zero issues)
  Config v2 SEEDED to live DB (v1 demoted inactive); integration 29/29 live. Onchain sub-score activates for scored tokens with tracked-wallet activity once orchestrator restarts on new code.

M2 Task 7: complete (commits 9a1799e..bbc5e9c, review Needs-fixes -> fixed)
  Fixed (Important): wallet POST passes only supplied fields + optional validated source ('manual'|'harvest') — no clobber of source/label/tags on repeat POST; enables Task 8 harvest attribution.

M2 Task 8: complete (commits 11d8571..1570d44, review clean)
  Minor (defer): ageLabel(x,x) dead second arg in 3 spots; tag chips keyed by string (dup-tag console warning); one-off handlers lack unmount guards (codebase convention).

=== ALL 8 M2 TASKS COMPLETE — 145/145 unit, 29/29 integration (live), typechecks, build green. Next: whole-branch review, live restart, PR. ===

=== M2 FINAL WHOLE-BRANCH REVIEW (opus): verdict "With fixes" — all fixed (commit 973a9ff + 1 cosmetic followup) ===
Fixed (Important x7): ingester bounded 15/cycle w/ rotation; momentum guard (hard_fail both endpoints + availability equality — reviewer measured 6/15 pending candidates were artifacts); telegram startup log; smart-money netSol sign flipped to net-bought; harvest relabeled "recent traders" + empty/failure states; PnL "(30d)" labels + docstrings; minors bundle (storeRaw skip-empty, PATCH/DELETE address validation, unacked-alert 90d prune, APP_BASE_URL README, active-only aggregates).
LIVE RESTART VERIFIED (reviewer's predictions exact): first alerter tick fired 9 (predicted ~9 post-fix), delivered 0 (dormant OK), second tick 0 (dedup holds); telegram dormant log present; config v1/v2 ensured; wallet-ingest zeros; scoring 150/cycle. Alerts page + nav badge live in browser (9 momentum alerts w/ ack). Cosmetic: rounded momentum delta.
DoD REMAINING: user's BotFather setup (TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID [+APP_BASE_URL for phone deep links]) + tracked wallets added -> first convergence alert on phone.
Final: 8/8 tasks + fix wave. 147/147 unit, 33/33 integration (live), typechecks, build green.

========================================
# M2.1 — Row Enrichment — Ledger
Branch: m2.1-row-enrichment; Base: 09f719fb2fcc79ea0f9b14584b3a3faeba91a847
Env: live Postgres + M2 orchestrator + dev server RUNNING — agents don't touch; controller migrates/restarts.

M2.1 Task 1: complete (6a5a9c5..e0347a0, review Needs-fixes -> fixed & live-proven)
  Fixed (Important): imageUrl no-wipe guard now integration-tested (34/34 live); txns null semantics exact per plan. Migration 0005 APPLIED live by controller.

M2.1 Task 2: complete (43d707e..da857c9, review clean — zero issues, guards re-verified live)

M2.1 Task 3: complete (2474344..6799353, review clean)
  Minor (defer): compactNum 999999->"1000.0K" (spec-formula artifact); skeleton rows still 30px vs 44px real rows.
=== ALL 3 M2.1 TASKS COMPLETE — 157/157 unit, 35/35 integration (live). Whole-branch check = live visual verification (mini-milestone; per-task reviews covered cross-boundary naming). ===
LIVE VERIFIED: thumbnails (real CDN images + letter fallbacks), CA snippet + copy CA per row, Txns column (compact nums), whale column (0s pre-wallets), 44px rows, 927 tracked. Migration 0005 applied; orchestrator + dev server restarted on M2.1 code; 401 tokens with images within 2 refresh cycles.

M2.1 addendum (user-driven iterations on PR #7): InsightX bubbles button + hover lightbox.
  Debugging chain (all real): /solana/ slug boots dead route (SPA 200s everything; only /sol/ resolves — caught via USER's URL bar); boot spinner + empty-map hint added; FINAL FIX: single global lightbox host via useBubblesLightbox hook (per-row overlays died on virtualizer re-sorts/unmounts + could stack; keyed iframe per token). USER-CONFIRMED working live.
  Lessons: SPA 200s are not route validation; verify iframes from the EMBEDDING origin; overlays don't belong inside virtualized rows.

========================================
# M2.2 — Accumulation Detection — Ledger
Branch: m2.2-accumulation-detection (stacked on m2.1, PR #7 open); Base: 09e4a70f309c20747fe17ecd99ee49f7e0c406ed
Plan: docs/superpowers/plans/2026-08-01-m2.2-accumulation-detection.md
Env: live Postgres + M2.1 orchestrator + dev server RUNNING (agents hands-off); HELIUS + BIRDEYE keys set (telegram still unset); controller migrates/seeds/restarts.
Source of truth: thinking-source/detection-rules.md (user's trading rules — literal mapping).

M2.2 Task 1: complete (2f11d72..0dd30fd, review clean)
  Minor (defer): negative-holder pass-through untested (contract-compliant); TOKEN_OVERVIEW_URL not exported (style).

M2.2 Task 2: complete (c94912f..2c227be, review clean; migration 0006 APPLIED live; integration suite green live incl. new holder/accum cases)
  Minor (defer): insertAccumulationCheck loose typing until Task 4's AccumulationResult exists (tighten then).
  CORRECTION to Task 2 entry: first live integration run had 1 failure — NOT Task 2's doing: dashboard.integration.test.ts used a fixed 2026-07-30 ts that aged out of the 48h active-universe window (calendar time-bomb, same class as the M1.5 momentum test). Fixed with relative ts; suite now fully green live.

M2.2 Task 3: complete (5c5aed9..a792724, review clean; live integration 43/43 incl. rotation ordering)
  Note for Task 5: holderSamplerTargets applies the 48h active-window to watchlisted tokens TOO (documented divergence from enrichmentTargets' watchlist-bypass) — accumulationTargets must pick a semantic deliberately, not copy blindly.

M2.2 Task 4: committed (61230a6..37c01b3) — opus review verdict: "Approved with fixes" — FIXES PENDING (next action):
  MUST FIX before Task 5:
    1. Decorrelate buyers.strong from holders.strong (currently identical measurement — double-counts toward the >=4-strong gate; tie buyers.strong to the buys-count trend itself).
    2. Gate netBuy/topWallets on a min-sample count (add cfg minSamples.recent — single-sample netBuy currently yields met+strong).
    3. Add cfg accumulation.distributionSellMult (red flag 5 currently borrows washVolumeMult).
    4. Minor: holders.strong missing `met &&` guard; freeze/factory the shared INSUFFICIENT object; orchestrator startup log still says "config v1/v2 ensured" (v3 now); test comment typo 25.6->26.0.
    5. Add contract comment on AccumInput: caller MUST window all series by windowH (detector doesn't — Task 5's accumulationSeries is responsible; cfg.windowH otherwise unused).
    6. Consider concentration red flag (top10 RISING reads as strong; doc's "extreme concentration" flag unimplemented — absolute gate in gates.ts partially covers; surface to user).
  USER RATIFICATION NEEDED (their trading rules — 4 questions):
    A. price.strong = drawdown >= 2x dumpDrawdownPct (50%+) — "deeper dump = stronger signal"? (or cap it — deep dumps are often rugs)
    B. Liquidity condition rejects GROWING liquidity (>15% growth = unmet) — doc says "stable or increasing" (line 90) vs "slowly increasing" (§5). Which?
    C. tracked.topWalletSells is collected but UNUSED (top-wallet dumping detected only via top10Pct proxy) — OK for v1?
    D. Wash-trading baseline = leave-one-out mean (undisclosed implementer choice; statistically better than plain window-avg but different from design wording) — ratify?
  Remaining tasks: 5 (detector job/tier + alert), 6 (queries/API), 7 (UI). Then whole-branch review, migration/seed v3 = seed already? (v3 seed committed in Task 4 but NOT YET applied live — controller must npm run db:seed after fixes), orchestrator restart, PR (stacked on #7).
M2.2 Task 3 addendum: LIVE-VERIFIED after controller restart — first unpaced cycle hit free-tier 1rps (13/15 errors); added 1.1s pacing + first-error-reason logging (commit on branch); paced cycle: sampled 15, errors 0. Holder data flowing (17 samples, 4..7157 holders). Orchestrator now on M2.2 branch code; v3 config seeded active at startup.

M2.2 Task 4: COMPLETE (61230a6..6dc309b, opus review + user ratifications + fix wave re-verified zero-issues)
  User ratified: deep-dump cap (strong dd in [50,65]); liquidity stable-or-increasing (growth passes, strong when >=0); topWalletSells unused v1; leave-one-out wash baseline.
  Fixes: buyers.strong decorrelated (strongBuysGrowthPct 50); minSamples.recent 3 gate; distributionSellMult 4; extreme-concentration red flag (top10>=30 veto); minors (met&& guard, insufficient() factory, v3 log, windowing contract comment).
  Config v3 blob RE-SEEDED live with new fields. 239/239 unit.

M2.2 Task 5: complete (6299587..f9e6464, review clean; live integration 55/55)
  Minor (defer to whole-branch): netInflowSol fixed-24h vs windowH split untested with windowH!=24 (coincide at default 24h; doc-commented); stale alerter test comment (2-of-3 -> 2-of-4).

M2.2 Task 6: complete (7dd8b09..005ed96, review clean — zero issues; live integration 56/56)

M2.2 Task 7: complete (204ce7e..4f58663, review clean)
=== ALL 7 M2.2 TASKS COMPLETE — 252/252 unit, 56/56 integration (live), typechecks, build green. Next: whole-branch review, restart services, browser verify, PR. ===

M2.2 whole-branch review (opus): 3 Important + minors -> fix wave 419fd24 -> re-verified RESOLVED, Ready to merge. Residual: ACCUM_INTERVAL_MS coupling comment added by controller. Deferred kept: dead exports (latestAccumStatuses/latestHolderSampleAges), tick try/catch pattern, netBuy/buyers rolling-counter annotation.
Live verify (2026-08-01): orchestrator restarted on final code (task b3oiu6y52) — v3 active, birdeye enabled, holder-sample {15,0}, accum-detector {checked:19, flagged:0, errors:0} (matches reviewer prediction: all none, ~half extreme-concentration flags, netBuy insufficient — honesty, not failure). Dev server restarted (serverId eaab46e1). Browser: 14-col dashboard w/ Accum column OK; token detail Accumulation section renders 6 conditions + red flag + proxy footer OK.
NOTE (out of scope, investigate separately): system-wide snapshot refresh yield collapsed ~1500/hr -> ~50/hr; binding constraint on netBuy ever having 3 fresh points. Discovery batch-refresh path (M1.6), untouched by M2.2.

=== 2026-08-01: PRs #7 (M2.1) and #8 (M2.2) MERGED to main (retarget-before-delete order; branches deleted local+remote). Local on main @ 594a11c; running services untouched (content identical). Next up: snapshot-yield collapse investigation (task chip), Telegram keys, M3 charts. ===
