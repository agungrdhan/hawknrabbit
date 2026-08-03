# M4 — Post-Dump Entity Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split the scanner into Early Stage | Post-Dump | All tabs, with a new background post-dump detector (ATH/drawdown band + bottoming price structure from our own history + five new GMGN fields) feeding the Post-Dump tab.

**Architecture:** Five new nullable GMGN fields ride the existing gmgn-stats tier into `wallet_stats`. A pure `evaluatePostDump` engine (config v5) consumes a dedicated hourly series query + wallet stats; a 10-min detector tier writes append-only `post_dump_checks`; the dashboard reads the latest status via a lateral. The higher-lows algorithm moves to a shared `priceStructure` module consumed by both detectors.

**Tech Stack:** Drizzle + postgres.js (migration 0010), Vitest (pure-engine TDD + live integration), Next 15 (tab bar + URL-persisted view).

## Global Constraints

- Spec: `docs/superpowers/specs/2026-08-03-m4-postdump-entity-design.md` — binding, incl. the §3 criteria table (thresholds verbatim: ATH >750_000; drawdown ≥90 AND ≤95 INCLUSIVE band; top10 <20; dev ≤0; insiders ≤0; snipers <45; holders >850; rug <50; phishing <25; bundler <25; fees >50; liq >20_000; vol2d >70_000; MA share ≥80; strict `<`/`>` everywhere except the inclusive band and the ≤0 exact-zeros).
- Branch `m4-postdump-entity` from `main`. Commits: `git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit …`.
- Verdict composition identical to quality: any `violated` ⇒ `fail`; all 15 `met` ⇒ `pass`; else `unchecked`. Null-strict ONLY for liquidity and volume2d-with-no-current-volume; everything else null/insufficient ⇒ `unchecked`.
- athRef order: GMGN `athMcap` first, observed (max recorded mcap, full retention) second, both-null ⇒ ath+drawdown `unchecked`; detail strings name the source.
- `view` param: `earlystage` (default when absent; `quality` accepted as alias) | `postdump` | `all`. Post-dump tab drops `fail`, keeps `pass`+`unchecked`. Existing accum/safety/mcap composition and sparklines-after-view-filter unchanged.
- Accumulation detector behavior MUST NOT change from the priceStructure extraction — its existing test suite passing unchanged is the guard.
- Config v5 = spread v4 + `version:'v5'` + `postdump` block (exact values in Task 3), seeded ACTIVE, v1–v4 immutable; `getActiveConfig` fallback → v5; startup log `config v1..v5 ensured (v5 active)`.
- Known repo lessons: raw `Date` in sql templates throws — `.toISOString()::timestamptz`; parameterized-IN via `sql.join`; rotation/recency ordering uses `NULLS FIRST` on attempt/check timestamps; controller applies migrations & seeds (never the implementer); GRID/headers/TableRow change together.
- Guards per task: `npm test`, `npm run test:integration` (live Postgres `postgres://scanner:scanner@localhost:5432/scanner`), `npm run typecheck`, `npm run typecheck:web`; web tasks also `npm -w @scanner/web run build`.

---

### Task 1: GMGN fields + schema (migration 0010: wallet_stats columns + post_dump_checks)

**Files:**
- Modify: `packages/core/src/adapters/gmgn.ts`, `packages/core/src/adapters/gmgn.test.ts`, `packages/core/src/adapters/__fixtures__/gmgn-token-stat.json`
- Modify: `packages/core/src/db/schema.ts`, `packages/core/src/repo/walletStats.ts`, `packages/core/src/repo/walletStats.integration.test.ts`
- Create: `packages/core/drizzle/0010_*.sql` (generated)

**Interfaces:**
- Produces: `GmgnTokenStats` + `GmgnStatsRow` gain `devPct, snipersPct, rugPct, totalFeesSol, athMcap` (all `number | null`); `walletStats` columns `dev_pct, snipers_pct, rug_pct, total_fees_sol, ath_mcap`; new table `postDumpChecks`.

- [ ] **Step 1: Extend the fixture** — add to the fixture's `data` object (values are synthetic like the rest of the file; keep `_synthetic` marker): `"dev_hold_rate": 0.0, "sniper_hold_rate": 0.31, "rug_ratio": 0.25, "total_fees_sol": 87.5, "max_marketcap": 1250000`.

- [ ] **Step 2: Failing parser tests** — extend the existing fixture test:

```ts
expect(s.devPct).toBeCloseTo(0);          // 0 is a real value, not null
expect(s.snipersPct).toBeCloseTo(31);     // ratio ×100
expect(s.rugPct).toBeCloseTo(25);
expect(s.totalFeesSol).toBeCloseTo(87.5); // SOL amount — NOT percent-scaled
expect(s.athMcap).toBe(1250000);          // USD — NOT percent-scaled
```

and extend the malformed-body all-null expectation object with the five new `null`s. Run `npm test -- gmgn` → FAIL.

- [ ] **Step 3: Implement** — `GmgnTokenStats` gains the five fields; `parseTokenStats`'s `empty` object and return gain (candidate chains follow the existing I4 pattern — raw `??` selection, then coercion):

```ts
    devPct: pct(d.dev_hold_rate ?? d.dev_percentage ?? d.creator_hold_rate),
    snipersPct: pct(d.sniper_hold_rate ?? d.top_sniper_hold_rate ?? d.snipers_percentage),
    rugPct: pct(d.rug_ratio ?? d.dev_rug_ratio),
    totalFeesSol: num(d.total_fees_sol ?? d.fees_sol ?? d.creator_fee_sol),
    athMcap: num(d.max_marketcap ?? d.ath_market_cap ?? d.max_market_cap),
```

(`totalFeesSol`/`athMcap` use `num()` — they are absolute values, never ratio-scaled. Note this in a comment; the pending browser capture at `thinking-source/gmgn-capture/` reconciles all names.)

- [ ] **Step 4: Schema** — `walletStats` gains five nullable columns (`doublePrecision('dev_pct')`, `doublePrecision('snipers_pct')`, `doublePrecision('rug_pct')`, `doublePrecision('total_fees_sol')`, `doublePrecision('ath_mcap')`). Append after `accumulationChecks`:

```ts
export const postDumpChecks = pgTable('post_dump_checks', {
  id: serial('id').primaryKey(),
  tokenCa: text('token_ca').notNull(),
  ts: timestamp('ts', { withTimezone: true }).notNull().defaultNow(),
  status: text('status').notNull(), // 'pass' | 'fail' | 'unchecked'
  criteria: jsonb('criteria').notNull(),
  athRef: jsonb('ath_ref'), // { source: 'gmgn'|'observed', mcap: number } | null
  windowH: integer('window_h').notNull(),
}, (t) => ({ byTokenTs: index('post_dump_token_ts_idx').on(t.tokenCa, t.ts) }));
```

Generate migration 0010 (drizzle-kit); verify it contains the five ALTERs + CREATE TABLE + index. Do NOT apply (controller does).

- [ ] **Step 5: Repo** — `GmgnStatsRow` gains the five fields; `insertWalletStats` maps them 1:1. Extend the existing round-trip integration test: insert with `devPct: 0, snipersPct: null, rugPct: 25, totalFeesSol: 87.5, athMcap: 1_250_000`, assert `devPct === 0` (not null), `snipersPct === null`, the rest round-trip. (Integration blocked until controller applies 0010 — same DONE_WITH_CONCERNS protocol as M3.5 Task 2 if so.)

- [ ] **Step 6: Guards + commit**

```bash
git add packages/core/src/adapters packages/core/src/db/schema.ts packages/core/src/repo/walletStats.ts packages/core/src/repo/walletStats.integration.test.ts packages/core/drizzle
git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit -m "feat(m4): five GMGN post-dump fields + post_dump_checks schema (migration 0010)"
```

---

### Task 2: priceStructure extraction + post-dump series query

**Files:**
- Create: `packages/core/src/scoring/priceStructure.ts`, `packages/core/src/scoring/priceStructure.test.ts`
- Modify: `packages/core/src/scoring/accumulation.ts` (delete moved functions, import instead)
- Create: `packages/core/src/queries/postdump.ts`, `packages/core/src/queries/postdump.integration.test.ts`
- Modify: `packages/core/src/index.ts`

**Interfaces:**
- Produces:
  - `priceStructure.ts`: `localMinima(prices: number[]): number[]`, `hasHigherLows(prices: number[]): boolean`, `hasLowerLows(prices: number[]): boolean` (moved VERBATIM from accumulation.ts — semantics frozen), plus new: `movingAverage(values: number[], window: number): (number | null)[]` (null until `window` points seen) and `maStructureShare(hourlyCloses: number[], windowN: number, shortW: number, longW: number): number | null` — over the LAST `windowN` closes, the fraction (0–100) sitting strictly above BOTH their MA(shortW) and MA(longW); indices whose MAs are undefined are excluded; returns null when ZERO closes are evaluable.
  - `postdump.ts`: `interface PostDumpSeriesData { hourlyPrices: number[]; currentMcap: number | null; observedAthMcap: number | null; vol24Now: number | null; vol24Prev: number | null }`; `postDumpSeries(ca: string, totalHours: number): Promise<PostDumpSeriesData>` (hourly avg-price buckets over `totalHours`, oldest→newest, empty buckets omitted; `observedAthMcap` = `max(mcap)` over ALL retained snapshots; `vol24Now` = latest snapshot volume_24h; `vol24Prev` = newest snapshot volume_24h in the window [now−26h, now−22h], null if none); `latestPostDumpCheck(ca)` and `insertPostDumpCheck(ca, r: PostDumpResult, windowH: number)` land in Task 4, NOT here.

- [ ] **Step 1: Failing unit tests** (`priceStructure.test.ts`)

```ts
import { describe, it, expect } from 'vitest';
import { localMinima, hasHigherLows, hasLowerLows, movingAverage, maStructureShare } from './priceStructure.js';

describe('moved verbatim (frozen semantics)', () => {
  it('localMinima: interior points <= both neighbors', () => {
    expect(localMinima([3, 1, 2, 0.5, 4])).toEqual([1, 0.5]);
  });
  it('hasHigherLows needs >=2 rising minima; hasLowerLows the inverse', () => {
    expect(hasHigherLows([5, 1, 4, 2, 5])).toBe(true);
    expect(hasHigherLows([5, 2, 4, 1, 5])).toBe(false);
    expect(hasLowerLows([5, 2, 4, 1, 5])).toBe(true);
  });
});

describe('movingAverage', () => {
  it('null until the window fills, then rolling mean', () => {
    expect(movingAverage([1, 2, 3, 4], 3)).toEqual([null, null, 2, 3]);
  });
  it('window longer than series -> all null', () => {
    expect(movingAverage([1, 2], 5)).toEqual([null, null]);
  });
});

describe('maStructureShare', () => {
  it('flat series sits AT the MAs, not above -> 0', () => {
    expect(maStructureShare(Array(10).fill(5), 4, 2, 3)).toBe(0);
  });
  it('rising series: closes above both MAs -> 100', () => {
    const rising = Array.from({ length: 12 }, (_, i) => i + 1);
    expect(maStructureShare(rising, 4, 2, 3)).toBe(100);
  });
  it('mixed: exactly the above-both fraction of evaluable closes', () => {
    // closes [1..7, 3]: last-4 window = [5,6,7,3]; with shortW=2/longW=3 all evaluable;
    // 5,6,7 above both, 3 below -> 75
    expect(maStructureShare([1, 2, 3, 4, 5, 6, 7, 3], 4, 2, 3)).toBe(75);
  });
  it('insufficient history (no evaluable closes) -> null, never a guess', () => {
    expect(maStructureShare([1, 2], 4, 2, 3)).toBeNull();
    expect(maStructureShare([], 4, 2, 3)).toBeNull();
  });
});
```

Run `npm test -- priceStructure` → FAIL.

- [ ] **Step 2: Implement `priceStructure.ts`** — move `localMinima`/`hasHigherLows`/`hasLowerLows` bodies UNCHANGED from accumulation.ts (export all three), then:

```ts
/** Rolling mean; index i is null until `window` points are available (i >= window - 1). */
export function movingAverage(values: number[], window: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i]!;
    if (i >= window) sum -= values[i - window]!;
    if (i >= window - 1) out[i] = sum / window;
  }
  return out;
}

/** Over the last `windowN` closes: % strictly above BOTH MAs. Closes whose MAs are
 *  undefined (not enough history) are excluded; zero evaluable closes -> null. */
export function maStructureShare(
  hourlyCloses: number[], windowN: number, shortW: number, longW: number,
): number | null {
  const maS = movingAverage(hourlyCloses, shortW);
  const maL = movingAverage(hourlyCloses, longW);
  const start = Math.max(0, hourlyCloses.length - windowN);
  let evaluable = 0, above = 0;
  for (let i = start; i < hourlyCloses.length; i++) {
    if (maS[i] == null || maL[i] == null) continue;
    evaluable++;
    if (hourlyCloses[i]! > maS[i]! && hourlyCloses[i]! > maL[i]!) above++;
  }
  return evaluable === 0 ? null : (above / evaluable) * 100;
}
```

In `accumulation.ts`: delete the three moved functions, add `import { localMinima, hasHigherLows, hasLowerLows } from './priceStructure.js';` (keep any existing re-exports of `hasHigherLows`/`hasLowerLows` working via `export { … }` if index.ts or tests import them from accumulation — check first and preserve import paths).

- [ ] **Step 3: Behavioral guard** — run `npm test -- accumulation` → the full accumulation suite passes UNCHANGED (62 tests).

- [ ] **Step 4: Failing integration test** (`postdump.integration.test.ts`) — fixtures: token with snapshots at −80h (mcap 2_000_000, the observed ATH, price 10), −30h (price 4, vol 40_000), −24h±0 (vol 50_000), −1h (mcap 150_000, price 1, vol 60_000); assert `postDumpSeries(ca, 98)`: `observedAthMcap === 2_000_000` (found beyond the 98h window? NO — −80h is inside 98h; ALSO insert one snapshot at −200h with mcap 3_000_000 and assert observedAthMcap === 3_000_000 to prove full-retention scan), `currentMcap === 150_000`, `vol24Now === 60_000`, `vol24Prev === 50_000` (the −24h snapshot), `hourlyPrices` ascending-time and containing the bucketed values. Cleanup before/after; relative timestamps only. Run → FAIL.

- [ ] **Step 5: Implement `postdump.ts`** — hourly buckets exactly like `series.ts`'s `bucketed()` pattern (bucketSec = 3600, start = `new Date(Date.now() - totalHours * 3600_000)`, `.toISOString()::timestamptz`, avg price per bucket, GROUP BY/ORDER BY bucket); `observedAthMcap` = `SELECT max(mcap)::float FROM token_snapshots WHERE token_ca = ${ca}` (NO time bound — full retention); `currentMcap`/`vol24Now` from the latest snapshot; `vol24Prev` via the [−26h, −24h+2h] window query from Interfaces. Export from index.ts: `postDumpSeries, type PostDumpSeriesData` plus the five priceStructure exports.

- [ ] **Step 6: Guards + commit**

```bash
git add packages/core/src/scoring/priceStructure.ts packages/core/src/scoring/priceStructure.test.ts packages/core/src/scoring/accumulation.ts packages/core/src/queries/postdump.ts packages/core/src/queries/postdump.integration.test.ts packages/core/src/index.ts
git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit -m "feat(m4): shared priceStructure module + post-dump series query"
```

---

### Task 3: Pure `evaluatePostDump` + config v5 (TDD-heavy)

**Files:**
- Create: `packages/core/src/scoring/postdump.ts`, `packages/core/src/scoring/postdump.test.ts`
- Modify: `packages/core/src/scoring/config.ts`, `packages/core/src/db/seed.ts`, `packages/core/src/scoring/config.integration.test.ts` (fallback assertions v4→v5), `apps/workers/src/orchestrator.ts` (startup log line only), `packages/core/src/index.ts`

**Interfaces:**
- Produces:

```ts
type PostDumpKey = 'ath' | 'drawdown' | 'top10' | 'dev' | 'insiders' | 'snipers' | 'holders'
  | 'rug' | 'phishing' | 'bundler' | 'fees' | 'liquidity' | 'volume2d' | 'higherLow' | 'maStructure';
interface PostDumpInput {
  series: PostDumpSeriesData;               // Task 2
  latest: GmgnStatsRow | null;              // newest wallet_stats
  birdeyeHolders: number | null;
  liquidityUsd: number | null;              // latest snapshot
}
interface PostDumpResult {
  verdict: 'pass' | 'fail' | 'unchecked';
  criteria: Record<PostDumpKey, { status: 'met' | 'violated' | 'unchecked'; detail: string }>;
  athRef: { source: 'gmgn' | 'observed'; mcap: number } | null;
}
function evaluatePostDump(input: PostDumpInput, cfg: PostDumpConfig): PostDumpResult;
interface PostDumpConfig {
  minAthMcap: number; drawdownMinPct: number; drawdownMaxPct: number;
  top10Pct: number; devPct: number; insidersPct: number; snipersPct: number;
  minHolders: number; rugPct: number; phishingPct: number; bundlerPct: number;
  minTotalFeesSol: number; minLiquidityUsd: number; minVolume2dUsd: number;
  maSharePct: number; maShortH: number; maLongH: number; windowH: number; minPricePoints: number;
  detector: { capPerCycle: number; intervalMin: number };
}
```

- [ ] **Step 1: Failing tests** — the behavioral contract (write ALL of these):

```ts
import { describe, it, expect } from 'vitest';
import { evaluatePostDump } from './postdump.js';
import { DEFAULT_POSTDUMP_CONFIG } from './config.js';

const cfg = DEFAULT_POSTDUMP_CONFIG;
// 98 hourly closes: 50h of high prices (10) then a dump to ~0.8 with rising lows above MAs…
// build helpers per case instead of one god-fixture.
const gmgnGood = {
  ts: new Date(), topHoldersPct: 15, bundlerPct: 20, phishingPct: 10, insidersPct: 0,
  holders: 1000, freshWallets: null, bundledWallets: null,
  devPct: 0, snipersPct: 30, rugPct: 20, totalFeesSol: 80, athMcap: 1_000_000,
};
function mkInput(over: Partial<{ series: any; latest: any; birdeyeHolders: number | null; liquidityUsd: number | null }> = {}) {
  return {
    series: {
      hourlyPrices: [], currentMcap: 75_000, observedAthMcap: 900_000,
      vol24Now: 50_000, vol24Prev: 30_000,
      ...(over.series ?? {}),
    },
    latest: 'latest' in over ? over.latest : gmgnGood,
    birdeyeHolders: over.birdeyeHolders ?? null,
    liquidityUsd: over.liquidityUsd ?? 30_000,
  };
}

describe('athRef fallback order', () => {
  it('gmgn athMcap wins over observed; detail names the source', () => {
    const r = evaluatePostDump(mkInput(), cfg);
    expect(r.athRef).toEqual({ source: 'gmgn', mcap: 1_000_000 });
    expect(r.criteria.ath.detail).toMatch(/gmgn/i);
  });
  it('observed when gmgn null; unchecked when both null', () => {
    const r = evaluatePostDump(mkInput({ latest: { ...gmgnGood, athMcap: null } }), cfg);
    expect(r.athRef).toEqual({ source: 'observed', mcap: 900_000 });
    const r2 = evaluatePostDump(mkInput({ latest: { ...gmgnGood, athMcap: null }, series: { observedAthMcap: null } }), cfg);
    expect(r2.criteria.ath.status).toBe('unchecked');
    expect(r2.criteria.drawdown.status).toBe('unchecked');
  });
});

describe('drawdown band — INCLUSIVE at both edges', () => {
  // athRef = 1_000_000 (gmgn); drawdown = 1 - currentMcap/1_000_000
  const at = (mcap: number) => evaluatePostDump(mkInput({ series: { currentMcap: mcap } }), cfg).criteria.drawdown.status;
  it('exactly 90% (mcap 100_000) -> met; exactly 95% (50_000) -> met', () => {
    expect(at(100_000)).toBe('met');
    expect(at(50_000)).toBe('met');
  });
  it('89.9% -> violated (not dumped enough); 95.1% -> violated (dead)', () => {
    expect(at(101_000)).toBe('violated');
    expect(at(49_000)).toBe('violated');
  });
  it('no current mcap -> unchecked', () => {
    expect(at(null as unknown as number)).toBe('unchecked');
  });
});

describe('exact-zero criteria', () => {
  it('dev 0 -> met; dev 0.1 -> violated; dev null -> unchecked', () => {
    expect(evaluatePostDump(mkInput(), cfg).criteria.dev.status).toBe('met');
    expect(evaluatePostDump(mkInput({ latest: { ...gmgnGood, devPct: 0.1 } }), cfg).criteria.dev.status).toBe('violated');
    expect(evaluatePostDump(mkInput({ latest: { ...gmgnGood, devPct: null } }), cfg).criteria.dev.status).toBe('unchecked');
  });
});

describe('strict thresholds', () => {
  it('top10 exactly 20 -> violated; holders exactly 850 -> violated; fees exactly 50 -> violated', () => {
    expect(evaluatePostDump(mkInput({ latest: { ...gmgnGood, topHoldersPct: 20 } }), cfg).criteria.top10.status).toBe('violated');
    expect(evaluatePostDump(mkInput({ latest: { ...gmgnGood, holders: 850 } }), cfg).criteria.holders.status).toBe('violated');
    expect(evaluatePostDump(mkInput({ latest: { ...gmgnGood, totalFeesSol: 50 } }), cfg).criteria.fees.status).toBe('violated');
  });
  it('holders falls back to birdeye when gmgn null', () => {
    const r = evaluatePostDump(mkInput({ latest: { ...gmgnGood, holders: null }, birdeyeHolders: 900 }), cfg);
    expect(r.criteria.holders.status).toBe('met');
  });
});

describe('market-strict vs history-lenient', () => {
  it('liquidity null -> violated -> verdict fail even with everything else null', () => {
    const r = evaluatePostDump(mkInput({ latest: null, liquidityUsd: null }), cfg);
    expect(r.criteria.liquidity.status).toBe('violated');
    expect(r.verdict).toBe('fail');
  });
  it('volume2d: both points -> sum compared (50k+30k=80k > 70k met); prev missing -> unchecked; now missing -> violated', () => {
    expect(evaluatePostDump(mkInput(), cfg).criteria.volume2d.status).toBe('met');
    expect(evaluatePostDump(mkInput({ series: { vol24Prev: null } }), cfg).criteria.volume2d.status).toBe('unchecked');
    expect(evaluatePostDump(mkInput({ series: { vol24Now: null } }), cfg).criteria.volume2d.status).toBe('violated');
  });
});

describe('price structure delegates to priceStructure helpers', () => {
  it('too few price points -> higherLow AND maStructure unchecked', () => {
    const r = evaluatePostDump(mkInput({ series: { hourlyPrices: [1, 2, 3] } }), cfg);
    expect(r.criteria.higherLow.status).toBe('unchecked');
    expect(r.criteria.maStructure.status).toBe('unchecked');
  });
  it('rising 98h series -> both met (share 100 >= 80)', () => {
    const rising = Array.from({ length: 98 }, (_, i) => 1 + i * 0.01 + (i % 7 === 3 ? -0.02 : 0)); // rising with dips = higher lows
    const r = evaluatePostDump(mkInput({ series: { hourlyPrices: rising } }), cfg);
    expect(r.criteria.maStructure.status).toBe('met');
  });
});

describe('verdict composition', () => {
  it('all 15 met -> pass (construct the full happy path)', () => {
    const rising = Array.from({ length: 98 }, (_, i) => 1 + i * 0.01 + (i % 7 === 3 ? -0.02 : 0));
    const r = evaluatePostDump(mkInput({ series: { hourlyPrices: rising, currentMcap: 80_000 } }), cfg);
    expect(r.verdict).toBe('pass');
  });
  it('gmgn all-null + market fine -> unchecked, never pass/fail', () => {
    const r = evaluatePostDump(mkInput({ latest: null }), cfg);
    expect(r.verdict).toBe('unchecked');
  });
});
```

Run → FAIL.

- [ ] **Step 2: Config** — `PostDumpConfig` interface (Interfaces above) + `postdump?: PostDumpConfig` on `ScoringConfig` (v5+ comment, same optionality rationale as siblings) +:

```ts
export const DEFAULT_POSTDUMP_CONFIG: PostDumpConfig = {
  minAthMcap: 750_000, drawdownMinPct: 90, drawdownMaxPct: 95,
  top10Pct: 20, devPct: 0, insidersPct: 0, snipersPct: 45,
  minHolders: 850, rugPct: 50, phishingPct: 25, bundlerPct: 25,
  minTotalFeesSol: 50, minLiquidityUsd: 20_000, minVolume2dUsd: 70_000,
  maSharePct: 80, maShortH: 20, maLongH: 50, windowH: 48, minPricePoints: 12,
  detector: { capPerCycle: 100, intervalMin: 10 },
};
export const DEFAULT_V5_CONFIG: ScoringConfig = {
  ...DEFAULT_V4_CONFIG, version: 'v5', postdump: DEFAULT_POSTDUMP_CONFIG,
};
```

`getActiveConfig` fallback → `DEFAULT_V5_CONFIG`. `seed.ts`: v4 flips `active: false`, append v5 upsert `active: true`, update log strings. `config.integration.test.ts` fallback assertions v4→v5. Orchestrator startup log → `config v1..v5 ensured (v5 active)`.

- [ ] **Step 3: Implement `postdump.ts`** — pure; reuse the three-way helper style from `quality.ts` (maxPct/market-min patterns can be local copies — quality's helpers are file-private; do NOT export them from quality.ts, keep the engines decoupled). Key logic:

```ts
const athRef: PostDumpResult['athRef'] =
  L?.athMcap != null ? { source: 'gmgn', mcap: L.athMcap }
  : s.observedAthMcap != null ? { source: 'observed', mcap: s.observedAthMcap }
  : null;
// ath: athRef null -> unchecked; else met iff athRef.mcap > cfg.minAthMcap (strict)
// drawdown: athRef null OR currentMcap null -> unchecked; else
//   dd = (1 - s.currentMcap / athRef.mcap) * 100; met iff dd >= drawdownMinPct && dd <= drawdownMaxPct (inclusive)
// dev/insiders: value == null -> unchecked; met iff value <= cfg.devPct (0) — exact-zero via <=
// volume2d: vol24Now == null -> violated; vol24Prev == null -> unchecked;
//   else met iff (vol24Now + vol24Prev) > minVolume2dUsd
// higherLow: hourlyPrices.length < minPricePoints -> unchecked; else met iff hasHigherLows(last windowH points)
//   (slice the LAST min(windowH, length) points — the series spans maLongH + windowH)
// maStructure: maStructureShare(hourlyPrices, windowH, maShortH, maLongH) — null -> unchecked; met iff share >= maSharePct
```

Verdict identical to quality's composition. Every detail string carries measured value + threshold + (for ath/drawdown) the athRef source. Exports in index.ts: `evaluatePostDump` + types + `DEFAULT_POSTDUMP_CONFIG, DEFAULT_V5_CONFIG`.

- [ ] **Step 4: Guards + commit** — `npm test -- postdump` PASS, full `npm test`, `npm run test:integration`, typechecks. Do NOT re-seed live (controller).

```bash
git add packages/core/src/scoring/postdump.ts packages/core/src/scoring/postdump.test.ts packages/core/src/scoring/config.ts packages/core/src/db/seed.ts packages/core/src/scoring/config.integration.test.ts apps/workers/src/orchestrator.ts packages/core/src/index.ts
git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit -m "feat(m4): pure evaluatePostDump engine + config v5 (seeded active)"
```

---

### Task 4: post_dump_checks repo + targets + detector tier

**Files:**
- Create: `packages/core/src/repo/postDumpChecks.ts` (insert/latest), extend `packages/core/src/queries/postdump.ts` (`postDumpTargets`), `packages/core/src/repo/snapshots.ts` (retention +14d post_dump_checks)
- Create: `apps/workers/src/jobs/postDumpDetector.ts`, `apps/workers/src/jobs/postDumpDetector.test.ts`
- Modify: `apps/workers/src/orchestrator.ts`, `packages/core/src/index.ts`
- Create/extend: `packages/core/src/queries/postdump.integration.test.ts` (targets + repo round-trip)

**Interfaces:**
- Produces: `insertPostDumpCheck(ca: string, r: PostDumpResult, windowH: number): Promise<void>`; `latestPostDumpCheck(ca): Promise<{ status: string; criteria: unknown; athRef: unknown; windowH: number; ts: Date } | null>`; `postDumpTargets(cap: number, minLiquidityUsd: number, minAthMcap: number): Promise<string[]>`; `runPostDumpDetectionOnce(cfg: PostDumpConfig): Promise<{ checked: number; passed: number; errors: number }>`.

- [ ] **Step 1: Failing integration tests** — `postDumpTargets`: fixture CAs — in-prefilter (fresh snapshot, liq 30_000, one historical snapshot mcap 500_000 > 750_000×0.5) INCLUDED; low-liq EXCLUDED; low-max-mcap (max 200_000) EXCLUDED; stale-snapshot EXCLUDED; rotation: a CA with an old post_dump_checks row sorts AFTER a never-checked one. Repo round-trip: insert a `PostDumpResult`-shaped check, `latestPostDumpCheck` returns it (status/athRef/windowH), second insert becomes the latest. Run → FAIL.

- [ ] **Step 2: Implement**

`postDumpTargets` (in queries/postdump.ts, style of siblings):

```sql
SELECT t.ca FROM tokens t
JOIN LATERAL (SELECT s.liquidity_usd FROM token_snapshots s WHERE s.token_ca = t.ca ORDER BY s.ts DESC LIMIT 1) sn ON true
WHERE EXISTS (SELECT 1 FROM token_snapshots sx WHERE sx.token_ca = t.ca AND sx.ts > now() - interval '48 hours')
  AND sn.liquidity_usd > ${minLiquidityUsd}
  AND (SELECT max(s2.mcap) FROM token_snapshots s2 WHERE s2.token_ca = t.ca) > ${minAthMcap * 0.5}
ORDER BY (SELECT max(p.ts) FROM post_dump_checks p WHERE p.token_ca = t.ca) ASC NULLS FIRST
LIMIT ${n}
```

Repo: straight inserts/selects on `postDumpChecks` (latest = ORDER BY ts DESC, id DESC LIMIT 1 — the M3.5 tiebreak lesson). Retention: `DELETE FROM post_dump_checks WHERE ts < now() - interval '14 days'` in pruneOldRows.

`postDumpDetector.ts` (mirror accumDetector's shape):

```ts
export async function runPostDumpDetectionOnce(cfg: PostDumpConfig): Promise<{ checked: number; passed: number; errors: number }> {
  let checked = 0, passed = 0, errors = 0;
  const targets = await postDumpTargets(cfg.detector.capPerCycle, cfg.minLiquidityUsd, cfg.minAthMcap);
  for (const ca of targets) {
    try {
      const [series, detail] = await Promise.all([
        postDumpSeries(ca, cfg.maLongH + cfg.windowH),
        tokenDetail(ca), // carries wsLatest/birdeyeHolders/liquidityUsd — reuse, no bespoke query
      ]);
      if (!detail) continue;
      const r = evaluatePostDump({ series, latest: detail.wsLatest, birdeyeHolders: detail.birdeyeHolders, liquidityUsd: detail.liquidityUsd }, cfg);
      await insertPostDumpCheck(ca, r, cfg.windowH);
      checked++;
      if (r.verdict === 'pass') passed++;
    } catch (e) {
      errors++;
      console.error(`post-dump check failed for ${ca}:`, (e as Error).message);
    }
  }
  return { checked, passed, errors };
}
```

Unit test with mocked `@scanner/core` (pattern: accumDetector/gmgnStats tests): 2 targets, one evaluates pass, one throws → `{checked:1, passed:1, errors:1}`; insert called once.

Orchestrator: `const POSTDUMP_INTERVAL_MS = (cfg.postdump?.detector.intervalMin ?? 10) * 60_000` — read once at startup next to the other config reads; tier between accum-detector and alerts:

```ts
      if (dueNow(nextPostDump, now)) {
        const pdCfg = (await getActiveConfig()).postdump ?? DEFAULT_POSTDUMP_CONFIG;
        const r = await runPostDumpDetectionOnce(pdCfg);
        console.log(new Date().toISOString(), 'post-dump', r);
        nextPostDump = computeNextRun(now, POSTDUMP_INTERVAL_MS, now);
      }
```

- [ ] **Step 3: Guards + commit** (integration needs migration 0010 applied — DONE_WITH_CONCERNS protocol if not yet)

```bash
git add packages/core/src/repo/postDumpChecks.ts packages/core/src/repo/snapshots.ts packages/core/src/queries/postdump.ts packages/core/src/queries/postdump.integration.test.ts apps/workers/src/jobs/postDumpDetector.ts apps/workers/src/jobs/postDumpDetector.test.ts apps/workers/src/orchestrator.ts packages/core/src/index.ts
git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit -m "feat(m4): post-dump detector tier + targets + checks repo"
```

---

### Task 5: `pd` lateral + `view=postdump` API

**Files:**
- Modify: `packages/core/src/queries/dashboard.ts` (BASE + DashboardRow), `packages/core/src/queries/dashboard.integration.test.ts`
- Modify: `apps/web/app/api/tokens/route.ts`, `apps/web/src/hooks/useTokenPolling.ts`

**Interfaces:**
- Produces: `DashboardRow.postDumpStatus: string | null` (latest post_dump_checks.status); `ApiRow.postDumpStatus: string | null`; route `view` values `earlystage` (default, `quality` alias) | `postdump` | `all`.

- [ ] **Step 1: Failing integration test** — token with two post_dump_checks rows (older `unchecked`, newer `pass`): `tokenDetail(ca).postDumpStatus === 'pass'`; token without rows → null. Run → FAIL.

- [ ] **Step 2: BASE** — add lateral after `ac`: `LEFT JOIN LATERAL (SELECT p.status FROM post_dump_checks p WHERE p.token_ca = t.ca ORDER BY p.ts DESC, p.id DESC LIMIT 1) pd ON true` + select `pd.status AS "postDumpStatus"` + DashboardRow field. (mapRow: plain passthrough, no alias stripping needed — it's a declared field.)

- [ ] **Step 3: Route** — replace the view line:

```ts
const rawView = q.get('view');
const view = rawView === 'all' ? 'all' : rawView === 'postdump' ? 'postdump' : 'earlystage'; // absent/'quality'/'earlystage' -> earlystage
```

Quality evaluation + `withQuality` unchanged (quality attaches in every view). View filter becomes:

```ts
const viewed = view === 'earlystage' ? withQuality.filter((r) => r.quality.verdict !== 'fail')
  : view === 'postdump' ? withQuality.filter((r) => r.postDumpStatus !== 'fail')
  : withQuality;
```

`ApiRow` gains `postDumpStatus: string | null`.

- [ ] **Step 4: Guards + commit**

```bash
git add packages/core/src/queries/dashboard.ts packages/core/src/queries/dashboard.integration.test.ts apps/web/app/api/tokens/route.ts apps/web/src/hooks/useTokenPolling.ts
git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit -m "feat(m4): postDumpStatus lateral + view=postdump API"
```

---

### Task 6: Tab bar UI + per-tab Q semantics + URL persistence

**Files:**
- Modify: `apps/web/src/lib/filters.ts`, `apps/web/src/lib/filters.test.ts`
- Modify: `apps/web/src/components/FilterBar.tsx`, `apps/web/src/components/DashboardTable.tsx`
- Create: `apps/web/src/components/PostDumpBadge.tsx`

**Interfaces:**
- Produces: `Filters.view: 'earlystage' | 'postdump' | 'all'` (default `'earlystage'`); `<PostDumpBadge status={string | null} />`.

- [ ] **Step 1: Filters** — change the union + default; `buildQuery`: `if (f.view !== 'earlystage') qs.set('view', f.view);`. Tests: default omitted; `view=postdump` and `view=all` emitted. Fix the one stale `'quality'` literal the type change surfaces (typecheck finds it).

- [ ] **Step 2: Tab bar** — in `FilterBar.tsx`, replace the View `<label>`/`<select>` with:

```tsx
const TABS: { v: Filters['view']; label: string }[] = [
  { v: 'earlystage', label: 'Early Stage' }, { v: 'postdump', label: 'Post-Dump' }, { v: 'all', label: 'All' },
];
// …
<div className="flex gap-1">
  {TABS.map((t) => (
    <button key={t.v} onClick={() => set({ view: t.v })}
      className={`rounded border px-2 py-0.5 ${f.view === t.v
        ? 'border-emerald-700 text-emerald-400' : 'border-neutral-700 text-neutral-500 hover:text-neutral-300'}`}>
      {t.label}
    </button>
  ))}
</div>
```

Status-line copy: `earlystage` → existing "quality-screened" text; `postdump` → `showing {shown} post-dump candidates`; `all` → existing default; accum-composed variants keep their outermost precedence.

- [ ] **Step 3: URL persistence (view only)** — in `DashboardTable.tsx`: initialize `filters` from the URL and write back on change:

```tsx
const searchParams = useSearchParams();
const router = useRouter();
const pathname = usePathname();
const [filters, setFilters] = useState<Filters>(() => {
  const v = searchParams.get('view');
  return { ...DEFAULT_FILTERS, view: v === 'postdump' || v === 'all' ? v : 'earlystage' };
});
const onFiltersChange = useCallback((f: Filters) => {
  setFilters(f);
  const qs = new URLSearchParams(window.location.search);
  if (f.view === 'earlystage') qs.delete('view'); else qs.set('view', f.view);
  router.replace(`${pathname}${qs.size ? `?${qs}` : ''}`, { scroll: false });
}, [router, pathname]);
```

(`useSearchParams` in a client component that's already dynamically rendered — the dashboard page is `force-dynamic` via its API usage; verify the page builds; if Next demands a Suspense boundary for useSearchParams, wrap DashboardTable's export in one in the page file.) Pass `onFiltersChange` where `setFilters` was passed to FilterBar.

- [ ] **Step 4: PostDumpBadge + Q cell** —

```tsx
/** Post-dump verdict pill: ✓ pass · ? unchecked · ✗ fail (All view surfaces early-stage instead). */
export default function PostDumpBadge({ status }: { status: string | null }) {
  if (status === 'pass') return <span className="rounded-full border border-emerald-700 px-1.5 text-xs text-emerald-400">✓</span>;
  if (status === 'fail') return <span className="rounded-full border border-red-800 px-1.5 text-xs text-red-400">✗</span>;
  if (status === 'unchecked') return <span className="text-xs text-neutral-500">?</span>;
  return <span className="text-xs text-neutral-700">—</span>;
}
```

`TableRow` needs the active view: pass `view={filters.view}` down (add to props + memo comparator: `a.view === b.view`). Q cell becomes:

```tsx
<div>{view === 'postdump' ? <PostDumpBadge status={r.postDumpStatus} /> : <QualityBadge quality={r.quality} />}</div>
```

Empty state: add a postdump branch (precedence: error > accum-composed > postdump-empty > earlystage-empty > generic): "No tokens in the post-dump zone yet. The detector scans for coins down 90–95% from ATH with bottoming structure — candidates appear as the detector cycles (~10min)."

- [ ] **Step 5: Guards + commit**

```bash
git add apps/web/src/lib/filters.ts apps/web/src/lib/filters.test.ts apps/web/src/components/FilterBar.tsx apps/web/src/components/DashboardTable.tsx apps/web/src/components/PostDumpBadge.tsx apps/web/app 2>/dev/null || git add apps/web/src apps/web/app
git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit -m "feat(m4): Early Stage | Post-Dump | All tabs + per-tab Q semantics + URL view"
```

---

### Task 7: Token-detail Post-Dump checklist + docs

**Files:**
- Create: `apps/web/src/components/PostDumpChecklist.tsx`
- Modify: `apps/web/app/token/[ca]/page.tsx`, `README.md`

**Interfaces:**
- Consumes: `latestPostDumpCheck(ca)` from `@scanner/core` (Task 4).

- [ ] **Step 1: Component** — server-renderable, mirrors `QualityChecklist`'s markup exactly (verdict header line with athRef source+value and check age, 15 rows met ✓/violated ✗ red/unchecked ·, right-aligned muted details, footer). Fixed order + labels:

```ts
const ORDER = ['ath', 'drawdown', 'top10', 'dev', 'insiders', 'snipers', 'holders', 'rug', 'phishing', 'bundler', 'fees', 'liquidity', 'volume2d', 'higherLow', 'maStructure'];
const LABELS: Record<string, string> = {
  ath: 'ATH mcap > $750K', drawdown: 'Down 90–95% from ATH', top10: 'Top-10 holders < 20%',
  dev: 'Dev holding = 0%', insiders: 'Insiders = 0%', snipers: 'Snipers < 45%', holders: 'Holders > 850',
  rug: 'Dev rug history < 50%', phishing: 'Phishing < 25%', bundler: 'Bundler < 25%',
  fees: 'Total fees > 50 SOL', liquidity: 'Liquidity > $20K', volume2d: 'Volume 2d > $70K',
  higherLow: 'Higher low (48h)', maStructure: '≥80% of closes above MA20/50',
};
```

Guard malformed jsonb like `QualityChecklist`/`validConditions` do (fallback line, never crash); render "No post-dump check yet (detector cycles ~10min)." when `latestPostDumpCheck` is null.

- [ ] **Step 2: Page** — add `latestPostDumpCheck(ca)` to the existing `Promise.all`; render `<section>` "Post-Dump criteria" directly below the Early Stage (Quality criteria) section, same sibling markup.

- [ ] **Step 3: README** — Features gains `Post-Dump scanner tab: 15-criterion bottom-fishing screen (ATH drawdown band, dev/snipers/rug intel, higher-low + MA20/50 structure from own history)`; M4 subsection: detector cadence (100/10min, prefiltered), athRef fallback order, GMGN-blocked criteria stay unchecked, MA/higher-low honesty (hourly bucket proxy for closes).

- [ ] **Step 4: All guards + commit**

```bash
git add apps/web/src/components/PostDumpChecklist.tsx apps/web/app/token/[ca]/page.tsx README.md
git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit -m "feat(m4): token-detail post-dump checklist + docs"
```

---

## Plan self-review (done)

- **Spec coverage:** §1 tabs/alias/URL → Tasks 5–6; §2 GMGN fields → Task 1; §3 criteria/config v5 → Task 3 (all 15 + exact thresholds + inclusive band + exact zeros in tests); §4 detector/table/targets/retention → Tasks 1+4; §5 lateral/Q semantics/detail/empty state → Tasks 5–7; §7 test map embedded (accum-suite-unchanged guard in Task 2 Step 3).
- **Type consistency:** `PostDumpSeriesData` (T2) consumed by T3 input + T4 detector; `PostDumpResult` (T3) consumed by T4 repo; `postDumpStatus` string field consistent T5–T6; `latestPostDumpCheck` (T4) consumed by T7; view union `'earlystage'|'postdump'|'all'` consistent T5–T6.
- **Honest unknowns as protocol:** the five new GMGN field names are candidate chains reconciled by the pending capture (Task 1 notes it); MA "closes" are hourly bucket averages (documented in README task).
- **Decoupling choice:** quality.ts helpers stay private; postdump.ts has local helpers — small duplication chosen over cross-engine coupling (reviewers: this is deliberate).
