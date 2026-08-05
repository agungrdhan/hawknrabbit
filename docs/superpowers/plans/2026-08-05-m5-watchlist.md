# M5 — Watchlist Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One-click star with baseline capture, a dedicated uncapped `/watchlist` page, and a price-multiple-since-starred pill.

**Architecture:** `setWatchlist` is the single mutation path (baseline captured/cleared in one SQL statement); the watchlist page reuses the dashboard's row anatomy via a shared route-enrichment helper and existing cell components; `sinceStarPill` is a pure function.

**Tech Stack:** Drizzle migration 0013, Next 15 route handlers + server/client split, Vitest.

## Global Constraints

- Spec: `docs/superpowers/specs/2026-08-05-m5-watchlist-design.md` — binding (incl. §4 pill semantics: ratio ≥1.5 emerald INCLUSIVE, <0.9 red, `≥10 → Math.round + 'x'` else `toFixed(1) + 'x'`, null either side ⇒ `—`).
- Branch `m5-watchlist` from `main`. Commits: `git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit …`.
- ALL watchlist mutations go through `setWatchlist(ca, on)`; the narrative-save path must not clobber baselines on note-only saves.
- Star button: inside the Token cell, NO grid change; `preventDefault`+`stopPropagation` (rows are `<Link>`s).
- `/api/watchlist` reuses the SAME enrichment as `/api/tokens` via an extracted helper — no copy-paste divergence.
- Known repo lessons: latest-row queries tiebreak `ts DESC, id DESC`; raw Date in sql templates throws (`.toISOString()::timestamptz` — no Date params expected here); controller applies migrations; GRID/headers/cells change together in whatever table they live in.
- Guards per task: `npm test`, `npm run test:integration` (live Postgres `postgres://scanner:scanner@localhost:5432/scanner`), `npm run typecheck`, `npm run typecheck:web`; web tasks also `npm -w @scanner/web run build`.

---

### Task 1: Migration 0013 + setWatchlist + watchlistRows + narrative rewire

**Files:**
- Modify: `packages/core/src/db/schema.ts` (tokens: watchlistedAt, watchPriceUsd), generate `packages/core/drizzle/0013_*.sql`
- Create: `packages/core/src/repo/watchlist.ts`, `packages/core/src/repo/watchlist.integration.test.ts`
- Modify: `packages/core/src/queries/dashboard.ts` (BASE: expose `t.watchlisted_at AS "watchlistedAt", t.watch_price_usd AS "watchPriceUsd"`; DashboardRow fields; add `watchlistRows()`)
- Modify: the narrative-save write path — find it: `grep -rn "watchlist" packages/core/src/repo apps/web/app/api/tokens` (a repo function updates narrative_note/narrative_score/watchlist; the endpoint is `apps/web/app/api/tokens/[ca]/narrative/route.ts`) — rewire so a CHANGED watchlist value calls `setWatchlist` and an unchanged one leaves baseline columns untouched.
- Modify: `packages/core/src/index.ts` (exports)

**Interfaces:**
- Produces: `setWatchlist(ca: string, on: boolean): Promise<void>`; `watchlistRows(): Promise<DashboardRow[]>`; `DashboardRow.watchlistedAt: Date | null`, `DashboardRow.watchPriceUsd: number | null`.

- [ ] **Step 1: Schema** — `tokens` gains, after `athBackfilledAt`:

```ts
  // ★ baseline: set by setWatchlist(on) from the latest snapshot price at star time;
  // cleared on unstar. Re-starring starts a fresh baseline. Null price at star time
  // stays null (honest '—' multiple) — never backfilled retroactively.
  watchlistedAt: timestamp('watchlisted_at', { withTimezone: true }),
  watchPriceUsd: doublePrecision('watch_price_usd'),
```

Generate migration 0013; verify two ALTERs; do NOT apply (controller does).

- [ ] **Step 2: Failing integration tests** (`watchlist.integration.test.ts`):

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { eq, inArray } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import { tokens, tokenSnapshots } from '../db/schema.js';
import { setWatchlist } from './watchlist.js';
import { watchlistRows } from '../queries/dashboard.js';

const CA_PRICED = 'ITEST_WL_PRICED';
const CA_NOPRICE = 'ITEST_WL_NOPRICE';
const CA_ZERO_CONVICTION = 'ITEST_WL_ZERO';
const ALL = [CA_PRICED, CA_NOPRICE, CA_ZERO_CONVICTION];

describe('setWatchlist + watchlistRows (requires Postgres + migrations)', () => {
  beforeAll(async () => {
    const db = getDb();
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    await db.insert(tokens).values(ALL.map((ca) => ({ ca })));
    await db.insert(tokenSnapshots).values([
      { tokenCa: CA_PRICED, ts: new Date(Date.now() - 7200_000), priceUsd: 1.0, source: 'dexscreener' },
      { tokenCa: CA_PRICED, ts: new Date(Date.now() - 3600_000), priceUsd: 2.5, source: 'dexscreener' }, // latest
      { tokenCa: CA_NOPRICE, ts: new Date(Date.now() - 3600_000), source: 'dexscreener' },               // priceUsd null
      { tokenCa: CA_ZERO_CONVICTION, ts: new Date(Date.now() - 3600_000), priceUsd: 0.5, source: 'dexscreener' },
    ]);
  });
  afterAll(async () => {
    const db = getDb();
    await db.delete(tokenSnapshots).where(inArray(tokenSnapshots.tokenCa, ALL));
    await db.delete(tokens).where(inArray(tokens.ca, ALL));
    await closeDb();
  });

  it('star captures the LATEST snapshot price as baseline + stamps watchlisted_at', async () => {
    await setWatchlist(CA_PRICED, true);
    const [row] = await getDb().select().from(tokens).where(eq(tokens.ca, CA_PRICED));
    expect(row!.watchlist).toBe(true);
    expect(row!.watchPriceUsd).toBe(2.5); // latest, not the older 1.0
    expect(row!.watchlistedAt).not.toBeNull();
  });

  it('null-price token stars with null baseline (honest), still watchlisted', async () => {
    await setWatchlist(CA_NOPRICE, true);
    const [row] = await getDb().select().from(tokens).where(eq(tokens.ca, CA_NOPRICE));
    expect(row!.watchlist).toBe(true);
    expect(row!.watchPriceUsd).toBeNull();
  });

  it('unstar clears baseline; re-star re-baselines', async () => {
    await setWatchlist(CA_PRICED, false);
    let [row] = await getDb().select().from(tokens).where(eq(tokens.ca, CA_PRICED));
    expect(row!.watchlist).toBe(false);
    expect(row!.watchPriceUsd).toBeNull();
    expect(row!.watchlistedAt).toBeNull();
    await getDb().insert(tokenSnapshots).values({ tokenCa: CA_PRICED, ts: new Date(), priceUsd: 4.0, source: 'dexscreener' });
    await setWatchlist(CA_PRICED, true);
    [row] = await getDb().select().from(tokens).where(eq(tokens.ca, CA_PRICED));
    expect(row!.watchPriceUsd).toBe(4.0); // fresh baseline
  });

  it('watchlistRows: uncapped by conviction (zero-conviction token included), newest-starred first, carries baseline fields', async () => {
    await setWatchlist(CA_ZERO_CONVICTION, true); // starred AFTER CA_PRICED and CA_NOPRICE
    const rows = await watchlistRows();
    const mine = rows.filter((r) => ALL.includes(r.ca));
    expect(mine.map((r) => r.ca)).toContain(CA_ZERO_CONVICTION); // no score_history at all — still listed
    const iZero = rows.findIndex((r) => r.ca === CA_ZERO_CONVICTION);
    const iPriced = rows.findIndex((r) => r.ca === CA_PRICED);
    expect(iZero).toBeLessThan(iPriced); // newest star first
    expect(rows[iPriced]!.watchPriceUsd).toBe(4.0);
    expect(rows[iPriced]!.watchlistedAt).toBeInstanceOf(Date);
  });
});
```

Run → FAIL.

- [ ] **Step 3: Implement**

`repo/watchlist.ts`:

```ts
import { sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';

/** THE single watchlist mutation path: starring captures the price baseline in the same
 *  statement (latest snapshot price, may be null — honest); unstarring clears it so a
 *  re-star starts fresh. Never mutate tokens.watchlist anywhere else. */
export async function setWatchlist(ca: string, on: boolean): Promise<void> {
  if (on) {
    await getDb().execute(sql`
      UPDATE tokens SET watchlist = true, watchlisted_at = now(),
        watch_price_usd = (SELECT s.price_usd FROM token_snapshots s
                           WHERE s.token_ca = ${ca} ORDER BY s.ts DESC, s.id DESC LIMIT 1)
      WHERE ca = ${ca}
    `);
  } else {
    await getDb().execute(sql`
      UPDATE tokens SET watchlist = false, watchlisted_at = NULL, watch_price_usd = NULL
      WHERE ca = ${ca}
    `);
  }
}
```

`queries/dashboard.ts`: BASE select gains `t.watchlisted_at AS "watchlistedAt", t.watch_price_usd AS "watchPriceUsd"`; `mapRow` converts `watchlistedAt` via `r.watchlistedAt ? new Date(r.watchlistedAt) : null`; DashboardRow gains both fields; append:

```ts
/** The /watchlist page: every starred token, uncapped by conviction (starring a token
 *  is the strongest user signal there is — it must never fall out of view). */
export async function watchlistRows(): Promise<DashboardRow[]> {
  const rows = await getDb().execute(
    sql`${BASE} WHERE t.watchlist = true
      ORDER BY t.watchlisted_at DESC NULLS LAST LIMIT 500`,
  );
  return (rows as unknown as any[]).map(mapRow);
}
```

Narrative rewire: in the narrative-save repo function/route, read the token's current `watchlist` value; if the incoming value differs, call `setWatchlist(ca, incoming)`; the narrative UPDATE itself must no longer set the `watchlist` column. Add an integration test in the same file: star CA_PRICED, then simulate a note-only save (same watchlist value) → baseline unchanged; save with watchlist=false → cleared.

Exports: `setWatchlist`, `watchlistRows`.

- [ ] **Step 4: Guards + commit** (integration blocked on migration 0013 ⇒ DONE_WITH_CONCERNS protocol)

```bash
git add packages/core/src apps/web/app/api/tokens packages/core/drizzle
git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit -m "feat(m5): setWatchlist baseline capture + watchlistRows (migration 0013)"
```

---

### Task 2: Watch API + shared enrichment helper + star toggle on rows

**Files:**
- Create: `apps/web/app/api/tokens/[ca]/watch/route.ts`
- Create: `apps/web/src/lib/enrichRows.ts` (extracted from the tokens route)
- Modify: `apps/web/app/api/tokens/route.ts` (use the helper)
- Create: `apps/web/src/components/StarButton.tsx`
- Modify: `apps/web/src/components/DashboardTable.tsx` (star in Token cell), `apps/web/src/hooks/useTokenPolling.ts` (ApiRow fields)

**Interfaces:**
- Produces: `POST /api/tokens/:ca/watch` → setWatchlist(ca,true), `DELETE` → setWatchlist(ca,false), both return `{ ok: true }`; `enrichRows(rows: DashboardRow[], view: 'earlystage'|'postdump'|'all'): Promise<EnrichedRow[]>` — applies quality evaluation, view filtering, criteria-strip, sparklines EXACTLY as the tokens route does today (move, don't rewrite); `<StarButton ca watchlisted onToggled />`; `ApiRow` gains `watchlist: boolean; watchlistedAt: string | null; watchPriceUsd: number | null`.

- [ ] **Step 1: Watch route**:

```ts
import { NextResponse } from 'next/server';
import { setWatchlist } from '@scanner/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(_req: Request, ctx: { params: Promise<{ ca: string }> }) {
  const { ca } = await ctx.params;
  await setWatchlist(ca, true);
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ ca: string }> }) {
  const { ca } = await ctx.params;
  await setWatchlist(ca, false);
  return NextResponse.json({ ok: true });
}
```

- [ ] **Step 2: Extract `enrichRows`** — move the tokens route's post-`filtered` pipeline (quality attach with active config, view filter, criteria strip, sparklines merge) into `apps/web/src/lib/enrichRows.ts` as one exported async function taking `(rows, view)` and returning the final JSON-ready array; the tokens route calls it; behavior byte-identical (its own route tests/build are the guard — plus re-run the full guards).

- [ ] **Step 3: StarButton**:

```tsx
'use client';
import { useState } from 'react';

/** ★ toggle inside row links — must swallow the click so the row doesn't navigate. */
export default function StarButton(props: { ca: string; watchlisted: boolean; onToggled: () => void }) {
  const [busy, setBusy] = useState(false);
  const [local, setLocal] = useState<boolean | null>(null); // immediate icon flip; poll refresh is authoritative
  const on = local ?? props.watchlisted;
  return (
    <button
      title={on ? 'Remove from watchlist' : 'Add to watchlist'}
      disabled={busy}
      onClick={async (e) => {
        e.preventDefault();
        e.stopPropagation();
        setBusy(true);
        setLocal(!on);
        try {
          await fetch(`/api/tokens/${props.ca}/watch`, { method: on ? 'DELETE' : 'POST' });
          props.onToggled();
        } catch {
          setLocal(null); // revert on failure
        } finally {
          setBusy(false);
        }
      }}
      className={on ? 'text-amber-400' : 'text-neutral-600 hover:text-neutral-300'}
    >
      {on ? '★' : '☆'}
    </button>
  );
}
```

- [ ] **Step 4: Wire into the Token cell** — in `DashboardTable.tsx`'s `TableRow`, add `<StarButton ca={r.ca} watchlisted={r.watchlist} onToggled={props.onToggled} />` as the FIRST child of the Token cell's flex container (before `TokenAvatar`); thread a new `onToggled: () => void` prop through TableRow (memo comparator unchanged — it's a stable callback) wired to the polling hook's `refresh`. ApiRow gains the three fields.

- [ ] **Step 5: Guards + commit**

```bash
git add apps/web/app/api apps/web/src/lib/enrichRows.ts apps/web/src/components/StarButton.tsx apps/web/src/components/DashboardTable.tsx apps/web/src/hooks/useTokenPolling.ts
git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit -m "feat(m5): watch endpoints + star toggle on rows (shared enrichment helper)"
```

---

### Task 3: /watchlist page + Since-★ pill + nav + docs

**Files:**
- Create: `apps/web/app/api/watchlist/route.ts`, `apps/web/app/watchlist/page.tsx`
- Create: `apps/web/src/components/WatchlistTable.tsx`, `apps/web/src/components/SinceStar.tsx`, `apps/web/src/components/SinceStar.test.tsx`
- Modify: the nav component (find it: `grep -rn "Wallets" apps/web/src/components apps/web/app | grep -i nav` — add Watchlist link between Wallets and Alerts)
- Modify: `apps/web/src/components/DashboardTable.tsx` ONLY IF TokenAvatar needs exporting (export it; no other change)
- Modify: `README.md`

**Interfaces:**
- Consumes: `watchlistRows()`, `enrichRows(rows, 'all')` (watchlist view never drops rows), existing cells (TokenAvatar, CopyCA, Sparkline, AthCell, AccumPill, QualityBadge, StarButton), `ApiRow`.
- Produces: `GET /api/watchlist` → `{ rows: ApiRow[], serverTime }`; `sinceStarPill(baseline: number | null, current: number | null): { label: string; tone: 'none' | 'up' | 'flat' | 'down' }` exported from SinceStar.tsx.

- [ ] **Step 1: Failing pill tests**:

```tsx
import { describe, it, expect } from 'vitest';
import { sinceStarPill } from './SinceStar';

describe('sinceStarPill', () => {
  it('nulls -> none', () => {
    expect(sinceStarPill(null, 2).tone).toBe('none');
    expect(sinceStarPill(2, null).tone).toBe('none');
    expect(sinceStarPill(0, 2).tone).toBe('none'); // zero baseline is not a baseline
  });
  it('gains: 1.5x inclusive emerald; big multiples round', () => {
    expect(sinceStarPill(1, 1.5)).toEqual({ label: '1.5x', tone: 'up' });
    expect(sinceStarPill(1, 7.24)).toEqual({ label: '7.2x', tone: 'up' });
    expect(sinceStarPill(1, 12.4)).toEqual({ label: '12x', tone: 'up' });
  });
  it('flat band neutral; losses red', () => {
    expect(sinceStarPill(1, 1.1)).toEqual({ label: '1.1x', tone: 'flat' });
    expect(sinceStarPill(1, 0.9)).toEqual({ label: '0.9x', tone: 'flat' }); // 0.9 is NOT < 0.9
    expect(sinceStarPill(1, 0.4)).toEqual({ label: '0.4x', tone: 'down' });
  });
});
```

Run → FAIL.

- [ ] **Step 2: SinceStar** (`SinceStar.tsx`):

```tsx
/** Price multiple since starring — the "called it" metric. */
export function sinceStarPill(baseline: number | null, current: number | null):
  { label: string; tone: 'none' | 'up' | 'flat' | 'down' } {
  if (baseline == null || current == null || baseline <= 0) return { label: '—', tone: 'none' };
  const ratio = current / baseline;
  const label = ratio >= 10 ? `${Math.round(ratio)}x` : `${ratio.toFixed(1)}x`;
  return { label, tone: ratio >= 1.5 ? 'up' : ratio < 0.9 ? 'down' : 'flat' };
}

const TONE = {
  none: 'text-neutral-700',
  up: 'rounded-full border border-emerald-700 px-1.5 text-emerald-400',
  flat: 'rounded-full border border-neutral-700 px-1.5 text-neutral-400',
  down: 'rounded-full border border-red-900 px-1.5 text-red-400',
} as const;

export default function SinceStar(props: { baseline: number | null; current: number | null; starredAt: string | null }) {
  const pill = sinceStarPill(props.baseline, props.current);
  const ageH = props.starredAt ? (Date.now() - new Date(props.starredAt).getTime()) / 3_600_000 : null;
  const age = ageH == null ? null : ageH < 24 ? `${Math.round(ageH)}h` : `${(ageH / 24).toFixed(1)}d`;
  return (
    <div className="text-xs">
      <span className={TONE[pill.tone]}>{pill.label}</span>
      {age && <div className="mt-0.5 text-[10px] text-neutral-600">★ {age} ago</div>}
    </div>
  );
}
```

- [ ] **Step 3: API + page** — `/api/watchlist/route.ts`: `watchlistRows()` → `enrichRows(rows, 'all')` → JSON. `app/watchlist/page.tsx`: server shell (heading "Watchlist" + `<WatchlistTable />`) matching the wallets page's layout markup. `WatchlistTable.tsx` ('use client'): 20s-interval fetch of `/api/watchlist` (simple useState/useEffect poll with abort-on-unmount — model on useTokenPolling's skeleton minus filters/deltas), own GRID: `[40px_2.4fr_90px_64px_80px_90px_80px_70px_110px_60px_44px_60px_90px]` (★, Token, Since★, 24h, Conviction, MCap, Liq, Vol/MC, ATH, Accum, Q, Age, As of — 13 slots; header + row children counted together); rows are `<Link href=/token/[ca]>` like the dashboard; ★ column = `StarButton` with `onToggled` = the local refetch (unstarring removes the row on next poll); reuse `TokenAvatar` (export it from DashboardTable), `CopyCA`, `Sparkline`, `AthCell`, `AccumPill`, `QualityBadge`, `usd/ageLabel/freshness/volMc/shortCa` from lib/format. Empty state per spec §3.
- Middleware check: confirm `/watchlist` and `/api/watchlist` are inside the auth matcher (they will be unless the matcher whitelists — verify and note in report).

- [ ] **Step 4: Nav link** — add `Watchlist` between Wallets and Alerts in the nav component, same styling.

- [ ] **Step 5: README** — Features gains: `Watchlist: one-click ★ with price baseline, /watchlist page with since-★ multiple (7.2x pills)`; short M5 subsection (baseline semantics: captured at star time, cleared on unstar, honest — for pre-price stars).

- [ ] **Step 6: Guards + commit**

```bash
git add apps/web/app apps/web/src README.md
git -c user.name="Agung" -c user.email="agrdhan.me@gmail.com" commit -m "feat(m5): /watchlist page with since-star multiple"
```

---

## Plan self-review (done)

- **Spec coverage:** §1→Task 1 (incl. narrative rewire + note-only regression test), §2→Task 2, §3→Task 3 (page/API/enrichment reuse/empty state/nav/middleware check), §4→Task 3 pill (exact semantics tested incl. 1.5 inclusive and 0.9 boundary), §6 tests distributed.
- **Type consistency:** `setWatchlist`/`watchlistRows` (T1) consumed by T2/T3; `enrichRows(rows, view)` defined T2 consumed T3; ApiRow fields named identically in T2 (hook) and T3 (page); `sinceStarPill` tones used by its own TONE map.
- **No-grid-change star (T2) vs new 13-slot watchlist GRID (T3)** are different tables — no conflict.
- **Reuse over duplication:** enrichment helper extraction is a MOVE (behavior-identical guard = existing tests/build); watchlist table reuses all cell components; TokenAvatar export is the only dashboard touch in T3.
