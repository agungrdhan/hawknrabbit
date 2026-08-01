# M3 — Accum Filter + History Charts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Server-side Accum filter on the dashboard + history charts from our own DB (hero divergence chart, score history, liquidity/volume) + 24h price sparklines in dashboard rows.

**Architecture:** New `packages/core/src/queries/series.ts` does all bucketing in SQL (fixed bucket counts, avg per bucket, no interpolation). A new `/api/token/[ca]/series` route serves the detail charts (Recharts, lazy-loaded client-only). The accum filter switches `/api/tokens` into an unbounded accum-mode query so flagged tokens outside the top-200 conviction window still surface. Sparklines ride the existing 20s poll as one grouped query.

**Tech Stack:** Drizzle `sql` template + postgres.js, Next.js 15 App Router route handlers, Recharts (detail page only), hand-rolled SVG sparklines, Vitest (unit + live-Postgres integration).

## Global Constraints

- Spec: `docs/superpowers/specs/2026-08-01-m3-accum-filter-charts-design.md` — binding.
- Branch `m3-accum-filter-charts` from `main`. Commits: `git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit …`.
- Series windows whitelist: hours ∈ {24, 168, 336}; detail buckets = 300; sparkline buckets = 30, window 24h.
- Accum rank: `watch`=1 < `accumulation`=2 < `high_confidence`=3; filter value `accumMin ∈ 'any'|'watch'|'accumulation'|'high_confidence'`; API param name `accum`.
- Missing data ⇒ empty series array — never interpolate or guess.
- Recharts must never load on the dashboard route: client-only `next/dynamic` import on the token detail page only.
- Dashboard GRID goes 14 → 15 columns: sparkline column `64px` inserted between Token and Conviction; the single `GRID` constant, `headers` array, and `TableRow` children change together.
- No new libraries besides `recharts`. No schema migrations in this milestone.
- Existing no-filter dashboard behavior must be byte-identical (`accum` absent ⇒ exact current query path).
- Guards per task: `npm test`, `npm run test:integration` (live Postgres at `postgres://scanner:scanner@localhost:5432/scanner`), `npm run typecheck`, `npm run typecheck:web`; web-touching tasks also `npm -w @scanner/web run build`.

---

### Task 1: Series queries (`tokenSeries` + `sparklines`)

**Files:**
- Create: `packages/core/src/queries/series.ts`
- Create: `packages/core/src/queries/series.integration.test.ts`
- Modify: `packages/core/src/index.ts` (add exports)

**Interfaces:**
- Produces:
  - `type SeriesPoint = [tsMs: number, value: number]`
  - `interface TokenSeries { hours: number; price: SeriesPoint[]; liquidity: SeriesPoint[]; volume: SeriesPoint[]; holders: SeriesPoint[]; conviction: SeriesPoint[]; smartInflow: SeriesPoint[] }`
  - `tokenSeries(ca: string, hours: number, buckets = 300): Promise<TokenSeries>`
  - `sparklines(cas: string[], hours = 24, buckets = 30): Promise<Map<string, number[]>>` (map value: bucket-avg prices, oldest→newest, empty buckets omitted)

- [ ] **Step 1: Write the failing integration tests**

`packages/core/src/queries/series.integration.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { inArray, eq } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import { tokens, tokenSnapshots, holderSamples, wallets, walletEvents } from '../db/schema.js';
import { tokenSeries, sparklines } from './series.js';

const CA = 'ITEST_SERIES_1';
const CA_EMPTY = 'ITEST_SERIES_EMPTY';
const W = 'ITEST_SERIES_WALLET';
const SIGS = ['ITEST_SER_SIG_1', 'ITEST_SER_SIG_2', 'ITEST_SER_SIG_3'];
const h = 3600_000;

describe('tokenSeries / sparklines (requires Postgres + migrations)', () => {
  beforeAll(async () => {
    const db = getDb();
    await db.delete(walletEvents).where(inArray(walletEvents.txSig, SIGS));
    await db.delete(wallets).where(eq(wallets.address, W));
    await db.delete(holderSamples).where(inArray(holderSamples.tokenCa, [CA, CA_EMPTY]));
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, [CA, CA_EMPTY]));
    await db.delete(tokens).where(inArray(tokens.ca, [CA, CA_EMPTY]));
    await db.insert(tokens).values([{ ca: CA }, { ca: CA_EMPTY }]);
    // snapshots at -20h, -10h, -1h (inside 24h) and -30h (outside)
    await db.insert(tokenSnapshots).values([
      { tokenCa: CA, ts: new Date(Date.now() - 30 * h), priceUsd: 99, liquidityUsd: 9, volume24h: 9, source: 'dexscreener' },
      { tokenCa: CA, ts: new Date(Date.now() - 20 * h), priceUsd: 1.0, liquidityUsd: 100, volume24h: 10, source: 'dexscreener' },
      { tokenCa: CA, ts: new Date(Date.now() - 10 * h), priceUsd: 2.0, liquidityUsd: 200, volume24h: 20, source: 'dexscreener' },
      { tokenCa: CA, ts: new Date(Date.now() - 1 * h), priceUsd: 3.0, liquidityUsd: 300, volume24h: 30, source: 'dexscreener' },
    ]);
    await db.insert(holderSamples).values([
      { tokenCa: CA, ts: new Date(Date.now() - 5 * h), holders: 50 },
      { tokenCa: CA, ts: new Date(Date.now() - 2 * h), holders: 80 },
    ]);
    await db.insert(wallets).values({ address: W, label: 'itest', active: true });
    await db.insert(walletEvents).values([
      { wallet: W, tokenCa: CA, ts: new Date(Date.now() - 8 * h), side: 'buy', solAmount: 2, tokenAmount: 100, txSig: SIGS[0]! },
      { wallet: W, tokenCa: CA, ts: new Date(Date.now() - 4 * h), side: 'sell', solAmount: 0.5, tokenAmount: 25, txSig: SIGS[1]! },
      { wallet: W, tokenCa: CA, ts: new Date(Date.now() - 3 * h), side: 'buy', solAmount: 1, tokenAmount: 50, txSig: SIGS[2]! },
    ]);
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(walletEvents).where(inArray(walletEvents.txSig, SIGS));
    await db.delete(wallets).where(eq(wallets.address, W));
    await db.delete(holderSamples).where(inArray(holderSamples.tokenCa, [CA, CA_EMPTY]));
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, [CA, CA_EMPTY]));
    await db.delete(tokens).where(inArray(tokens.ca, [CA, CA_EMPTY]));
    await closeDb();
  });

  it('windows to `hours`, buckets ≤ requested, ascending midpoint timestamps inside the window', async () => {
    const s = await tokenSeries(CA, 24);
    expect(s.hours).toBe(24);
    expect(s.price.length).toBeGreaterThanOrEqual(3); // 3 in-window snapshots, distinct buckets
    expect(s.price.length).toBeLessThanOrEqual(300);
    const values = s.price.map(([, v]) => v);
    expect(values).toContain(1.0);
    expect(values).not.toContain(99); // -30h snapshot excluded
    const ts = s.price.map(([t]) => t);
    expect([...ts].sort((a, b) => a - b)).toEqual(ts); // ascending
    const start = Date.now() - 24 * h;
    for (const t of ts) { expect(t).toBeGreaterThan(start - 60_000); expect(t).toBeLessThan(Date.now() + 60_000); }
  });

  it('holders series present; empty for token with no samples', async () => {
    const s = await tokenSeries(CA, 24);
    expect(s.holders.map(([, v]) => v)).toEqual([50, 80]);
    const e = await tokenSeries(CA_EMPTY, 24);
    expect(e.price).toEqual([]);
    expect(e.holders).toEqual([]);
    expect(e.smartInflow).toEqual([]);
  });

  it('smartInflow is cumulative net SOL: buy 2 − sell 0.5 + buy 1 ⇒ last value 2.5', async () => {
    const s = await tokenSeries(CA, 24);
    expect(s.smartInflow.length).toBe(3); // 3 events in 3 distinct buckets
    expect(s.smartInflow[0]![1]).toBeCloseTo(2);
    expect(s.smartInflow[1]![1]).toBeCloseTo(1.5);
    expect(s.smartInflow[2]![1]).toBeCloseTo(2.5);
  });

  it('unknown CA returns all-empty series (no throw)', async () => {
    const s = await tokenSeries('ITEST_SERIES_NOPE', 24);
    expect(s.price).toEqual([]);
    expect(s.conviction).toEqual([]);
  });

  it('sparklines returns per-CA bucketed prices; CAs with no snapshots absent from map', async () => {
    const m = await sparklines([CA, CA_EMPTY], 24, 30);
    const sp = m.get(CA)!;
    expect(sp.length).toBeGreaterThanOrEqual(3);
    expect(sp.length).toBeLessThanOrEqual(30);
    expect(sp[sp.length - 1]).toBeCloseTo(3.0); // newest last
    expect(m.has(CA_EMPTY)).toBe(false);
    expect(await sparklines([], 24, 30)).toEqual(new Map());
  });
});
```

- [ ] **Step 2: Run to verify failure**

Run: `npm run test:integration -- series.integration`
Expected: FAIL — `series.js` module not found.

- [ ] **Step 3: Implement `series.ts`**

```ts
import { sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';

export type SeriesPoint = [tsMs: number, value: number];

export interface TokenSeries {
  hours: number;
  price: SeriesPoint[];
  liquidity: SeriesPoint[];
  volume: SeriesPoint[];
  holders: SeriesPoint[];
  conviction: SeriesPoint[];
  smartInflow: SeriesPoint[];
}

/**
 * Bucket a window into `buckets` fixed slots and average per slot, entirely in SQL.
 * The window start is computed in JS and passed in, so bucket math is deterministic
 * and testable; empty buckets are simply absent (no interpolation, per spec).
 */
function bucketed(table: string, valueExpr: string, ca: string, start: Date, bucketSec: number) {
  return getDb().execute(sql`
    SELECT floor(extract(epoch FROM (x.ts - ${start})) / ${bucketSec})::int AS b,
           avg(${sql.raw(valueExpr)})::float AS v
    FROM ${sql.raw(table)} x
    WHERE x.token_ca = ${ca} AND x.ts > ${start} AND ${sql.raw(valueExpr)} IS NOT NULL
    GROUP BY b ORDER BY b
  `);
}

function toPoints(rows: unknown, startMs: number, bucketSec: number): SeriesPoint[] {
  return (rows as any[]).map((r) => [Math.round(startMs + (Number(r.b) + 0.5) * bucketSec * 1000), Number(r.v)]);
}

export async function tokenSeries(ca: string, hours: number, buckets = 300): Promise<TokenSeries> {
  const start = new Date(Date.now() - hours * 3600_000);
  const startMs = start.getTime();
  const bucketSec = (hours * 3600) / buckets;

  const [price, liquidity, volume, holders, conviction, inflowRows] = await Promise.all([
    bucketed('token_snapshots', 'x.price_usd', ca, start, bucketSec),
    bucketed('token_snapshots', 'x.liquidity_usd', ca, start, bucketSec),
    bucketed('token_snapshots', 'x.volume_24h', ca, start, bucketSec),
    bucketed('holder_samples', 'x.holders', ca, start, bucketSec),
    bucketed('score_history', 'x.conviction', ca, start, bucketSec),
    getDb().execute(sql`
      SELECT floor(extract(epoch FROM (e.ts - ${start})) / ${bucketSec})::int AS b,
             sum(CASE e.side WHEN 'buy' THEN e.sol_amount ELSE -e.sol_amount END)::float AS v
      FROM wallet_events e
      JOIN wallets w ON w.address = e.wallet AND w.active = true
      WHERE e.token_ca = ${ca} AND e.ts > ${start}
      GROUP BY b ORDER BY b
    `),
  ]);

  // cumulative sum in JS: per-bucket net -> running total from window start
  let acc = 0;
  const smartInflow: SeriesPoint[] = (inflowRows as unknown as any[]).map((r) => {
    acc += Number(r.v);
    return [Math.round(startMs + (Number(r.b) + 0.5) * bucketSec * 1000), acc];
  });

  return {
    hours,
    price: toPoints(price, startMs, bucketSec),
    liquidity: toPoints(liquidity, startMs, bucketSec),
    volume: toPoints(volume, startMs, bucketSec),
    holders: toPoints(holders, startMs, bucketSec),
    conviction: toPoints(conviction, startMs, bucketSec),
    smartInflow,
  };
}

/**
 * One grouped statement for the whole dashboard page: 24h price per CA bucketed to
 * `buckets` slots. Returns oldest→newest averages; CAs with zero in-window snapshots
 * are absent from the map (row renders no sparkline).
 */
export async function sparklines(cas: string[], hours = 24, buckets = 30): Promise<Map<string, number[]>> {
  if (cas.length === 0) return new Map();
  const start = new Date(Date.now() - hours * 3600_000);
  const bucketSec = (hours * 3600) / buckets;
  const rows = await getDb().execute(sql`
    SELECT s.token_ca AS ca,
           floor(extract(epoch FROM (s.ts - ${start})) / ${bucketSec})::int AS b,
           avg(s.price_usd)::float AS v
    FROM token_snapshots s
    WHERE s.token_ca IN ${cas} AND s.ts > ${start} AND s.price_usd IS NOT NULL
    GROUP BY s.token_ca, b ORDER BY s.token_ca, b
  `);
  const out = new Map<string, number[]>();
  for (const r of rows as unknown as any[]) {
    const arr = out.get(r.ca) ?? [];
    arr.push(Number(r.v));
    out.set(r.ca, arr);
  }
  return out;
}
```

Note on `IN ${cas}`: drizzle's `sql` template renders arrays as `in (a, b, c)` via `sql`${cas}`` only with helpers — use the project's established parameterized-IN pattern instead (see `latestAccumStatuses` in `queries/accumulation.ts`): `sql.join(cas.map((c) => sql`${c}`), sql`, `)` wrapped in `IN (…)`. Do NOT use `ANY(${cas})` — postgres.js array binding rejected it before (recorded lesson).

- [ ] **Step 4: Export from `packages/core/src/index.ts`**

Add alongside the other query exports:

```ts
export { tokenSeries, sparklines, type SeriesPoint, type TokenSeries } from './queries/series.js';
```

- [ ] **Step 5: Run tests**

Run: `npm run test:integration -- series.integration` → PASS (all 5). Then full guards: `npm test`, `npm run test:integration`, `npm run typecheck`.

- [ ] **Step 6: Commit**

```bash
git add packages/core/src/queries/series.ts packages/core/src/queries/series.integration.test.ts packages/core/src/index.ts
git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit -m "feat(m3): tokenSeries + sparklines bucketed queries"
```

---

### Task 2: Series API route

**Files:**
- Create: `apps/web/app/api/token/[ca]/series/route.ts`

**Interfaces:**
- Consumes: `tokenSeries(ca, hours)` from `@scanner/core` (Task 1).
- Produces: `GET /api/token/:ca/series?hours=24|168|336` → `TokenSeries` JSON; invalid hours → 400 `{ error: 'hours must be 24, 168, or 336' }`; missing param defaults to 24.

- [ ] **Step 1: Implement the route**

```ts
import { NextResponse } from 'next/server';
import { tokenSeries } from '@scanner/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_HOURS = [24, 168, 336];

export async function GET(req: Request, ctx: { params: Promise<{ ca: string }> }) {
  const { ca } = await ctx.params;
  const raw = new URL(req.url).searchParams.get('hours');
  const hours = raw == null ? 24 : Number(raw);
  if (!ALLOWED_HOURS.includes(hours)) {
    return NextResponse.json({ error: 'hours must be 24, 168, or 336' }, { status: 400 });
  }
  return NextResponse.json(await tokenSeries(ca, hours));
}
```

(Next 15 route handlers receive `params` as a Promise — the `await ctx.params` is required, same as the existing `app/token/[ca]/page.tsx`.)

- [ ] **Step 2: Verify by hand against the dev DB**

Run: `npm run typecheck:web && npm -w @scanner/web run build`
Expected: clean. (Live curl verification happens in the controller's live pass; route logic is a thin whitelist over the integration-tested query.)

- [ ] **Step 3: Commit**

```bash
git add apps/web/app/api/token/[ca]/series/route.ts
git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit -m "feat(m3): /api/token/[ca]/series route"
```

---

### Task 3: Accum filter — query, API param, FilterBar chip

**Files:**
- Modify: `packages/core/src/queries/dashboard.ts` (add `accumDashboardRows`)
- Modify: `packages/core/src/index.ts` (export it)
- Create/extend: `packages/core/src/queries/dashboard.integration.test.ts` (new describe block)
- Modify: `apps/web/app/api/tokens/route.ts`
- Modify: `apps/web/src/lib/filters.ts`
- Modify: `apps/web/src/components/FilterBar.tsx`

**Interfaces:**
- Produces: `accumDashboardRows(min: 'watch' | 'accumulation' | 'high_confidence'): Promise<DashboardRow[]>`; `Filters.accumMin: 'any' | 'watch' | 'accumulation' | 'high_confidence'`; querystring param `accum`.

- [ ] **Step 1: Write the failing integration test** (append to `dashboard.integration.test.ts`)

```ts
describe('accumDashboardRows (requires Postgres + migrations)', () => {
  const CA_WATCH = 'ITEST_AF_WATCH';
  const CA_ACC = 'ITEST_AF_ACC';
  const CA_NONE = 'ITEST_AF_NONE';
  const ALL = [CA_WATCH, CA_ACC, CA_NONE];
  const fresh = new Date(Date.now() - 3600_000);

  beforeAll(async () => {
    const db = getDb();
    await db.delete(accumulationChecks).where(inArray(accumulationChecks.tokenCa, ALL));
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    await db.insert(tokens).values(ALL.map((ca) => ({ ca })));
    // all three active (fresh snapshot); none have scores -> outside any top-200-by-conviction logic
    await db.insert(tokenSnapshots).values(ALL.map((tokenCa) => ({ tokenCa, ts: fresh, mcap: 500_000, source: 'dexscreener' })));
    await db.insert(accumulationChecks).values([
      { tokenCa: CA_WATCH, ts: fresh, status: 'watch', conditions: {}, redFlags: [], windowH: 24 },
      { tokenCa: CA_ACC, ts: fresh, status: 'accumulation', conditions: {}, redFlags: [], windowH: 24 },
      { tokenCa: CA_NONE, ts: fresh, status: 'none', conditions: {}, redFlags: [], windowH: 24 },
    ]);
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(accumulationChecks).where(inArray(accumulationChecks.tokenCa, ALL));
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    await closeDb();
  });

  it('threshold watch includes watch+accumulation, excludes none', async () => {
    const cas = (await accumDashboardRows('watch')).map((r) => r.ca);
    expect(cas).toContain(CA_WATCH);
    expect(cas).toContain(CA_ACC);
    expect(cas).not.toContain(CA_NONE);
  });

  it('threshold accumulation excludes watch; higher rank sorts first', async () => {
    const rows = await accumDashboardRows('accumulation');
    const cas = rows.map((r) => r.ca);
    expect(cas).toContain(CA_ACC);
    expect(cas).not.toContain(CA_WATCH);
    const watchRows = await accumDashboardRows('watch');
    const iAcc = watchRows.findIndex((r) => r.ca === CA_ACC);
    const iWatch = watchRows.findIndex((r) => r.ca === CA_WATCH);
    expect(iAcc).toBeLessThan(iWatch); // rank DESC before conviction DESC
  });
});
```

Imports: add `accumDashboardRows` to the existing import from `./dashboard.js` and `accumulationChecks` is already imported. NOTE: this test file's other suites call `closeDb()` in their own `afterAll` — vitest runs describe blocks in one process per file, and `closeDb`/`getDb` in this project re-opens on demand; follow the existing pattern in the file (each suite cleans up its own rows; only the LAST `afterAll` in file order may call `closeDb()` — check what the file currently does and match it; if both existing suites call `closeDb()`, calling it here too is the established pattern).

- [ ] **Step 2: Run to verify failure**

Run: `npm run test:integration -- dashboard.integration` → FAIL (`accumDashboardRows` not exported).

- [ ] **Step 3: Implement `accumDashboardRows` in `dashboard.ts`**

```ts
/**
 * Accum-mode dashboard: EVERY active-universe token whose latest accumulation status
 * ranks >= `min` — deliberately NOT capped to the top-200-by-conviction window, because
 * accumulating tokens are usually low-attention tokens that live outside it (the whole
 * point of the filter). Bounded in practice by the detector band (tens of rows).
 * Rank: watch=1 < accumulation=2 < high_confidence=3.
 */
export async function accumDashboardRows(
  min: 'watch' | 'accumulation' | 'high_confidence',
): Promise<DashboardRow[]> {
  const minRank = { watch: 1, accumulation: 2, high_confidence: 3 }[min];
  const rows = await getDb().execute(
    sql`${BASE}
      WHERE (t.watchlist = true
         OR EXISTS (SELECT 1 FROM token_snapshots sx
                    WHERE sx.token_ca = t.ca AND sx.ts > now() - interval '48 hours'))
        AND CASE ac.status
              WHEN 'watch' THEN 1 WHEN 'accumulation' THEN 2 WHEN 'high_confidence' THEN 3
              ELSE 0 END >= ${minRank}
      ORDER BY CASE ac.status
              WHEN 'watch' THEN 1 WHEN 'accumulation' THEN 2 WHEN 'high_confidence' THEN 3
              ELSE 0 END DESC,
        sc.conviction DESC NULLS LAST
      LIMIT 500`,
  );
  return (rows as unknown as any[]).map(mapRow);
}
```

Export from `index.ts` next to `dashboardRows`.

- [ ] **Step 4: Run integration tests** → PASS.

- [ ] **Step 5: Wire the API param** (`apps/web/app/api/tokens/route.ts`)

Replace the `const [rows, total] = await Promise.all([...])` block:

```ts
import { dashboardRows, accumDashboardRows, countTokens } from '@scanner/core';
// …
const accum = q.get('accum'); // 'watch' | 'accumulation' | 'high_confidence' | null
const [rows, total] = await Promise.all([
  accum === 'watch' || accum === 'accumulation' || accum === 'high_confidence'
    ? accumDashboardRows(accum)
    : dashboardRows(Number.isFinite(limit) ? limit : 200),
  countTokens(),
]);
```

Everything downstream (the `filtered` post-filters) is unchanged and applies on top, per spec.

- [ ] **Step 6: Filters + FilterBar**

`apps/web/src/lib/filters.ts` — add to the interface and defaults:

```ts
export type AccumMin = 'any' | 'watch' | 'accumulation' | 'high_confidence';
// Filters gains: accumMin: AccumMin;
// DEFAULT_FILTERS gains: accumMin: 'any',
```

In `buildQuery`, after the `safety` line:

```ts
if (f.accumMin !== 'any') qs.set('accum', f.accumMin);
```

`apps/web/src/components/FilterBar.tsx` — add after the Safety `<label>`, matching its exact markup style:

```tsx
<label className="flex items-center gap-1">Accum ≥
  <select value={f.accumMin} onChange={(e) => set({ accumMin: e.target.value as Filters['accumMin'] })}
    className="bg-neutral-900 border border-neutral-700 rounded px-1">
    <option value="any">Any</option>
    <option value="watch">Watch</option>
    <option value="accumulation">ACC</option>
    <option value="high_confidence">HIGH</option>
  </select>
</label>
```

Also update the status line: when `f.accumMin !== 'any'`, the "top-200 window" text is wrong — render `showing {shown} accum-flagged · {total} tracked · refreshes 20s` in that case (ternary on `f.accumMin`).

- [ ] **Step 7: Guards + commit**

`npm test && npm run test:integration && npm run typecheck && npm run typecheck:web && npm -w @scanner/web run build` → all green.

```bash
git add packages/core/src/queries/dashboard.ts packages/core/src/queries/dashboard.integration.test.ts packages/core/src/index.ts apps/web/app/api/tokens/route.ts apps/web/src/lib/filters.ts apps/web/src/components/FilterBar.tsx
git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit -m "feat(m3): server-side accum filter (query + API + FilterBar)"
```

---

### Task 4: TokenCharts scaffold + hero divergence chart

**Files:**
- Modify: `apps/web/package.json` (add `recharts` — run `npm -w @scanner/web install recharts`)
- Create: `apps/web/src/components/charts/useSeries.ts`
- Create: `apps/web/src/components/charts/TokenCharts.tsx`
- Create: `apps/web/src/components/charts/TokenChartsLazy.tsx`
- Modify: `apps/web/app/token/[ca]/page.tsx` (mount between Accumulation section and BubblemapsEmbed)

**Interfaces:**
- Consumes: `GET /api/token/:ca/series?hours=…` (Task 2 response shape).
- Produces: `<TokenChartsLazy ca={string} accumStatus={string | null} />` — the ONLY export the page uses. `TokenCharts` also renders `{scoreChart}` and `{liqVolChart}` slots that Task 5 fills (Task 4 leaves those two `null`).

- [ ] **Step 1: Fetch hook** (`useSeries.ts`)

```ts
'use client';
import { useEffect, useState } from 'react';

export type SeriesPoint = [number, number];
export interface TokenSeries {
  hours: number;
  price: SeriesPoint[]; liquidity: SeriesPoint[]; volume: SeriesPoint[];
  holders: SeriesPoint[]; conviction: SeriesPoint[]; smartInflow: SeriesPoint[];
}
export type Hours = 24 | 168 | 336;

export function useSeries(ca: string, hours: Hours) {
  const [data, setData] = useState<TokenSeries | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let alive = true;
    const ctl = new AbortController();
    setLoading(true);
    setError(null);
    fetch(`/api/token/${ca}/series?hours=${hours}`, { cache: 'no-store', signal: ctl.signal })
      .then(async (res) => {
        if (!alive) return;
        if (!res.ok) throw new Error(`series fetch failed (${res.status})`);
        setData((await res.json()) as TokenSeries);
      })
      .catch((e) => { if (alive && (e as Error).name !== 'AbortError') setError((e as Error).message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; ctl.abort(); };
  }, [ca, hours]);

  return { data, error, loading };
}
```

- [ ] **Step 2: `TokenCharts.tsx` — hours toggle + hero chart**

```tsx
'use client';
import { useState } from 'react';
import {
  ResponsiveContainer, ComposedChart, Line, Area, XAxis, YAxis, Tooltip, Legend,
} from 'recharts';
import AccumPill from '../AccumPill';
import { useSeries, type Hours, type TokenSeries, type SeriesPoint } from './useSeries';

const HOURS: { v: Hours; label: string }[] = [
  { v: 24, label: '24h' }, { v: 168, label: '7d' }, { v: 336, label: '14d' },
];

const C = {
  price: '#34d399',    // emerald-400
  holders: '#fbbf24',  // amber-400
  inflow: '#818cf8',   // indigo-400
  grid: '#262626', text: '#737373', tip: '#171717',
};

function fmtTime(t: number, hours: Hours): string {
  const d = new Date(t);
  return hours === 24
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/** Merge sparse series onto one ts-keyed array for a shared Recharts x-axis/tooltip. */
export function mergeSeries(named: Record<string, SeriesPoint[]>): Record<string, number | null>[] {
  const byTs = new Map<number, Record<string, number | null>>();
  for (const [key, pts] of Object.entries(named)) {
    for (const [t, v] of pts) {
      const row = byTs.get(t) ?? { ts: t };
      row[key] = v;
      byTs.set(t, row);
    }
  }
  return [...byTs.values()].sort((a, b) => (a.ts as number) - (b.ts as number));
}

function ChartShell(props: { title: string; height: number; children: React.ReactNode; empty?: boolean; note?: string }) {
  return (
    <div className="rounded border border-neutral-800 p-3">
      <div className="mb-1 flex items-center gap-2 text-[11px] uppercase text-neutral-500">
        {props.title}
        {props.note && <span className="normal-case text-neutral-600">{props.note}</span>}
      </div>
      {props.empty
        ? <div className="grid h-24 place-items-center text-xs text-neutral-600">no data yet</div>
        : <div style={{ height: props.height }}>{props.children}</div>}
    </div>
  );
}

export default function TokenCharts(props: { ca: string; accumStatus: string | null }) {
  const [hours, setHours] = useState<Hours>(24);
  const { data, error, loading } = useSeries(props.ca, hours);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs text-neutral-500">
          <span className="uppercase">History</span>
          <AccumPill status={props.accumStatus} />
          <span className="text-neutral-600">divergence = holders/inflow up while price flat</span>
        </div>
        <div className="flex gap-1">
          {HOURS.map((h) => (
            <button key={h.v} onClick={() => setHours(h.v)}
              className={`rounded border px-2 py-0.5 text-xs ${hours === h.v
                ? 'border-emerald-700 text-emerald-400' : 'border-neutral-700 text-neutral-500 hover:text-neutral-300'}`}>
              {h.label}
            </button>
          ))}
        </div>
      </div>

      {error && <div className="rounded border border-red-900 bg-red-950/60 px-3 py-1.5 text-xs text-red-300">{error}</div>}
      {loading && !data && <div className="h-64 animate-pulse rounded bg-neutral-900" />}
      {data && <HeroChart data={data} hours={hours} />}
      {/* Task 5 mounts ScoreChart + LiqVolChart here */}
    </div>
  );
}

function HeroChart({ data, hours }: { data: TokenSeries; hours: Hours }) {
  const rows = mergeSeries({ price: data.price, holders: data.holders, inflow: data.smartInflow });
  const empty = data.price.length === 0 && data.holders.length === 0 && data.smartInflow.length === 0;
  return (
    <ChartShell title="Divergence — price vs holders vs smart-money inflow" height={260} empty={empty}>
      <ResponsiveContainer>
        <ComposedChart data={rows} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
          <XAxis dataKey="ts" type="number" domain={['dataMin', 'dataMax']} scale="time"
            tickFormatter={(t) => fmtTime(t, hours)} stroke={C.text} fontSize={10} />
          <YAxis yAxisId="price" orientation="left" stroke={C.price} fontSize={10} width={52}
            tickFormatter={(v) => v >= 0.01 ? v.toFixed(2) : v.toExponential(0)} />
          <YAxis yAxisId="holders" orientation="right" stroke={C.holders} fontSize={10} width={40} />
          <YAxis yAxisId="inflow" orientation="right" hide />
          <Tooltip
            contentStyle={{ background: C.tip, border: '1px solid #333', fontSize: 11 }}
            labelFormatter={(t) => new Date(t as number).toLocaleString()}
          />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          <Line yAxisId="price" dataKey="price" name="price $" stroke={C.price} dot={false} connectNulls strokeWidth={1.5} />
          <Line yAxisId="holders" dataKey="holders" name="holders" stroke={C.holders} dot={false} connectNulls strokeWidth={1.5} />
          <Area yAxisId="inflow" dataKey="inflow" name="smart inflow (SOL)" stroke={C.inflow}
            fill={C.inflow} fillOpacity={0.12} dot={false} connectNulls />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartShell>
  );
}
```

- [ ] **Step 3: Lazy wrapper** (`TokenChartsLazy.tsx` — the client boundary that keeps recharts out of every other bundle)

```tsx
'use client';
import dynamic from 'next/dynamic';

const TokenCharts = dynamic(() => import('./TokenCharts'), {
  ssr: false,
  loading: () => <div className="h-64 animate-pulse rounded bg-neutral-900" />,
});

export default function TokenChartsLazy(props: { ca: string; accumStatus: string | null }) {
  return <TokenCharts {...props} />;
}
```

- [ ] **Step 4: Mount on the detail page**

In `apps/web/app/token/[ca]/page.tsx`: import `TokenChartsLazy` and render `<TokenChartsLazy ca={ca} accumStatus={row.accumStatus} />` between the existing "Accumulation (detection rules)" section and the `BubblemapsEmbed` mount, inside the same section-stacking container the neighbors use (match their wrapper markup exactly — read the file first; `row` is the existing `tokenDetail` result variable, adjust the name to what the file actually uses).

- [ ] **Step 5: Unit test for `mergeSeries`** — create `apps/web/src/components/charts/mergeSeries.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { mergeSeries } from './TokenCharts';

describe('mergeSeries', () => {
  it('merges sparse series by timestamp, sorted ascending, nulls absent not fabricated', () => {
    const rows = mergeSeries({
      price: [[100, 1], [300, 3]],
      holders: [[200, 50]],
    });
    expect(rows).toEqual([
      { ts: 100, price: 1 },
      { ts: 200, holders: 50 },
      { ts: 300, price: 3 },
    ]);
  });
  it('empty input -> empty output', () => {
    expect(mergeSeries({ price: [], holders: [] })).toEqual([]);
  });
});
```

(If importing from the `.tsx` breaks the web test setup, move `mergeSeries` to `apps/web/src/lib/mergeSeries.ts` and import it in both places — the lib file is the preferred final home.)

- [ ] **Step 6: Guards + commit**

`npm test && npm run typecheck:web && npm -w @scanner/web run build` → green.

```bash
git add apps/web/package.json package-lock.json apps/web/src/components/charts apps/web/app/token apps/web/src/lib
git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit -m "feat(m3): hero divergence chart + hours toggle (recharts, lazy)"
```

---

### Task 5: Score history + liquidity/volume charts

**Files:**
- Modify: `apps/web/src/components/charts/TokenCharts.tsx`

**Interfaces:**
- Consumes: `TokenSeries` (`conviction`, `liquidity`, `volume`) already fetched by `useSeries` — NO new fetches.

- [ ] **Step 1: Add the two charts inside `TokenCharts` below `<HeroChart …/>`**

```tsx
{data && <ScoreChart data={data} hours={hours} />}
{data && <LiqVolChart data={data} hours={hours} />}
```

```tsx
function ScoreChart({ data, hours }: { data: TokenSeries; hours: Hours }) {
  const rows = mergeSeries({ conviction: data.conviction });
  return (
    <ChartShell title="Conviction history" height={140} empty={data.conviction.length === 0}>
      <ResponsiveContainer>
        <ComposedChart data={rows} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
          <XAxis dataKey="ts" type="number" domain={['dataMin', 'dataMax']} scale="time"
            tickFormatter={(t) => fmtTime(t, hours)} stroke={C.text} fontSize={10} />
          <YAxis domain={[0, 100]} stroke={C.text} fontSize={10} width={30} />
          <Tooltip contentStyle={{ background: C.tip, border: '1px solid #333', fontSize: 11 }}
            labelFormatter={(t) => new Date(t as number).toLocaleString()} />
          <Line dataKey="conviction" name="conviction" stroke={C.price} dot={false} connectNulls strokeWidth={1.5} />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartShell>
  );
}

function LiqVolChart({ data, hours }: { data: TokenSeries; hours: Hours }) {
  const rows = mergeSeries({ liquidity: data.liquidity, volume: data.volume });
  const empty = data.liquidity.length === 0 && data.volume.length === 0;
  return (
    <ChartShell title="Liquidity + volume" height={140} empty={empty} note="volume is DEX Screener 24h rolling">
      <ResponsiveContainer>
        <ComposedChart data={rows} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
          <XAxis dataKey="ts" type="number" domain={['dataMin', 'dataMax']} scale="time"
            tickFormatter={(t) => fmtTime(t, hours)} stroke={C.text} fontSize={10} />
          <YAxis yAxisId="liq" orientation="left" stroke={C.price} fontSize={10} width={52}
            tickFormatter={(v) => `$${Intl.NumberFormat('en', { notation: 'compact' }).format(v as number)}`} />
          <YAxis yAxisId="vol" orientation="right" hide />
          <Tooltip contentStyle={{ background: C.tip, border: '1px solid #333', fontSize: 11 }}
            labelFormatter={(t) => new Date(t as number).toLocaleString()} />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          <Line yAxisId="liq" dataKey="liquidity" name="liquidity $" stroke={C.price} dot={false} connectNulls strokeWidth={1.5} />
          <Bar yAxisId="vol" dataKey="volume" name="vol 24h $" fill={C.inflow} fillOpacity={0.4} />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartShell>
  );
}
```

Add `Bar` to the recharts import list.

- [ ] **Step 2: Guards + commit**

`npm test && npm run typecheck:web && npm -w @scanner/web run build` → green.

```bash
git add apps/web/src/components/charts/TokenCharts.tsx
git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit -m "feat(m3): conviction + liquidity/volume history charts"
```

---

### Task 6: Dashboard sparklines

**Files:**
- Modify: `apps/web/app/api/tokens/route.ts` (merge `spark`/`sparkDir` into rows)
- Modify: `apps/web/src/hooks/useTokenPolling.ts` (`ApiRow` fields)
- Create: `apps/web/src/components/Sparkline.tsx`
- Create: `apps/web/src/components/Sparkline.test.tsx` (path-builder unit test)
- Modify: `apps/web/src/components/DashboardTable.tsx` (GRID 15, header, row cell)

**Interfaces:**
- Consumes: `sparklines(cas)` from `@scanner/core` (Task 1).
- Produces: `ApiRow.spark: number[] | null`, `ApiRow.sparkDir: 'up' | 'down' | 'flat' | null`; `sparkPath(values: number[], w: number, h: number): string` exported from `Sparkline.tsx`.

- [ ] **Step 1: Unit test for the path builder**

```tsx
import { describe, it, expect } from 'vitest';
import { sparkPath } from './Sparkline';

describe('sparkPath', () => {
  it('maps first point to x=0 and last to x=w; higher value = lower y', () => {
    const d = sparkPath([1, 3, 2], 64, 20);
    expect(d.startsWith('M0,')). toBe(true);
    expect(d).toContain('64,');
    const ys = d.match(/[\d.]+,([\d.]+)/g)!.map((m) => Number(m.split(',')[1]));
    expect(ys[1]).toBeLessThan(ys[0]); // 3 sits above 1
  });
  it('single point and flat series render a horizontal midline, no NaN', () => {
    expect(sparkPath([2], 64, 20)).not.toContain('NaN');
    expect(sparkPath([2, 2, 2], 64, 20)).not.toContain('NaN');
  });
});
```

- [ ] **Step 2: Run to verify failure** — `npm test -- Sparkline` → FAIL (module missing).

- [ ] **Step 3: Implement `Sparkline.tsx`**

```tsx
import { memo } from 'react';

/** Pure: values -> SVG path in a w×h box, 1px padding; flat/single series = midline. */
export function sparkPath(values: number[], w: number, h: number): string {
  if (values.length === 0) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const pad = 1;
  const x = (i: number) => values.length === 1 ? 0 : (i / (values.length - 1)) * w;
  const y = (v: number) => span === 0 ? h / 2 : pad + (1 - (v - min) / span) * (h - 2 * pad);
  return values.map((v, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
}

const STROKE = { up: '#34d399', down: '#f87171', flat: '#525252' } as const;

export default memo(function Sparkline(props: { values: number[] | null; dir: 'up' | 'down' | 'flat' | null }) {
  if (!props.values || props.values.length < 2) {
    return <span className="text-neutral-700">·</span>;
  }
  return (
    <svg viewBox="0 0 64 20" width={64} height={20} aria-hidden>
      <path d={sparkPath(props.values, 64, 20)} fill="none"
        stroke={STROKE[props.dir ?? 'flat']} strokeWidth={1.2} />
    </svg>
  );
});
```

- [ ] **Step 4: API payload** — in `apps/web/app/api/tokens/route.ts`, after `filtered` is computed:

```ts
import { dashboardRows, accumDashboardRows, countTokens, sparklines } from '@scanner/core';
// …
const sparkMap = await sparklines(filtered.map((r) => r.ca));
const withSpark = filtered.map((r) => {
  const spark = sparkMap.get(r.ca) ?? null;
  const sparkDir = !spark || spark.length < 2 ? null
    : spark[spark.length - 1]! > spark[0]! ? 'up'
    : spark[spark.length - 1]! < spark[0]! ? 'down' : 'flat';
  return { ...r, spark, sparkDir };
});
return NextResponse.json({ rows: withSpark, total, serverTime: new Date().toISOString() });
```

(Sparklines computed AFTER filtering so the grouped query covers only rows actually returned.)

- [ ] **Step 5: `ApiRow`** (`useTokenPolling.ts`) — add:

```ts
spark: number[] | null; sparkDir: 'up' | 'down' | 'flat' | null;
```

- [ ] **Step 6: `DashboardTable.tsx`** — three synchronized edits:

1. GRID constant 14 → 15 (insert `64px` after `2.4fr`):
```ts
const GRID = 'grid grid-cols-[56px_2.4fr_64px_80px_90px_60px_90px_80px_70px_70px_60px_56px_60px_100px_90px] gap-x-2 px-2 items-center';
```
2. `headers` array — insert after the Token entry:
```ts
{ id: 'spark', label: '24h', sortable: false },
```
3. `TableRow` — insert after the Token cell (the `min-w-0` div), before the conviction div:
```tsx
<div><Sparkline values={r.spark} dir={r.sparkDir} /></div>
```
Import `Sparkline` at top. The memo comparator needs no change (`spark` rides on `r`; JSON identity-preservation in the hook handles unchanged rows).

- [ ] **Step 7: Guards + commit**

`npm test && npm run typecheck && npm run typecheck:web && npm -w @scanner/web run build` → green.

```bash
git add apps/web/src/components/Sparkline.tsx apps/web/src/components/Sparkline.test.tsx apps/web/src/components/DashboardTable.tsx apps/web/src/hooks/useTokenPolling.ts apps/web/app/api/tokens/route.ts
git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit -m "feat(m3): 24h price sparklines in dashboard rows"
```

---

### Task 7: Polish — states, poll cost, docs

**Files:**
- Modify: `README.md` (features list + M3 section)
- Modify: `apps/web/src/components/charts/TokenCharts.tsx` (only if a state below is missing)
- Verify-only: poll cost.

- [ ] **Step 1: State audit** — confirm each exists (add if missing, following the components' existing patterns): series fetch error line with the failing status; loading skeleton on first load AND on hours change (`loading && !data` covers first load; on toggle, keep the previous chart rendered while `loading` — do NOT blank it; if currently blanked, keep `data` rendered and add a subtle `opacity-60` while `loading`); per-chart "no data yet" empties (already in `ChartShell`); sparkline `·` placeholder for <2 points (already in `Sparkline`).

- [ ] **Step 2: Poll-cost check** — with dev server + orchestrator running:

```bash
for i in 1 2 3; do curl -s -o /dev/null -w "%{time_total}s\n" "http://localhost:3000/api/tokens?limit=200" -H "Cookie: $(cat /tmp/scanner-session-cookie 2>/dev/null)"; done
```

(Controller runs this in the live pass with a real session cookie.) Threshold per spec: p95 < ~500ms server-side. If exceeded: reduce sparkline `buckets` 30 → 15 in the route's `sparklines(...)` call — that is the documented knob, change nothing else.

- [ ] **Step 3: README** — features list gains: `Accum ≥ filter (server-side — flagged tokens surface even outside the top-200 window)`, `History charts from own DB: divergence hero (price vs holders vs smart inflow), conviction, liquidity/volume — 24h/7d/14d`, `24h price sparklines per row`. Note the sparkline bucket knob.

- [ ] **Step 4: Full guards + commit**

`npm test && npm run test:integration && npm run typecheck && npm run typecheck:web && npm -w @scanner/web run build` → green.

```bash
git add README.md apps/web/src/components/charts/TokenCharts.tsx
git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit -m "feat(m3): chart states polish + docs"
```

---

## Plan self-review (done)

- **Spec coverage:** §1→Task 3, §2→Tasks 1–2, §3→Tasks 4–5, §4→Tasks 1+6, §6 tests→embedded per task, §7 numbering matches. Volume "rolling" labeling → Task 5 `note`. Accum-mode status line copy → Task 3 Step 6.
- **Type consistency:** `SeriesPoint`/`TokenSeries` defined in core (Task 1) and mirrored in `useSeries.ts` (Task 4 — web cannot import core types into client bundles, mirror is intentional and commented); `accumMin`/`accum` naming consistent across filters/route/query; `spark`/`sparkDir` consistent across route/hook/table.
- **Known risk called out to implementers:** parameterized-IN pattern (NOT `ANY()`), Next 15 `await ctx.params`, recharts stays out of non-detail bundles via the `TokenChartsLazy` client boundary.
