# M1 — Score + Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the M0 pipeline's stored snapshots + safety checks into a ranked, refreshing scanner dashboard: a pure versioned scoring engine writes `score_history`, and a Next.js app (dashboard + token detail + single-user auth) reads it.

**Architecture:** Extends the M0 monorepo. `@scanner/core` gains a versioned scoring config, a pure `score()` engine (renormalized over available sub-scores with per-token completeness), score persistence, and dashboard queries. `@scanner/workers` gains a scorer job wired into the orchestrator. A new `apps/web` (Next.js App Router) reads only its own API routes, which read Postgres.

**Tech Stack:** (carried) Node 22, TypeScript 5, Drizzle, postgres.js, Postgres 16, Vitest. (new) Next.js 15 (App Router, React 19), Tailwind CSS 3.4, TanStack Table v8 + TanStack Virtual v3, `node:crypto` HMAC for session cookies.

**Depends on:** M0 (`m0-pipeline-spike`). This plan's branch (`m1-score-dashboard`) is stacked on M0; rebase onto `main` after M0 merges.

## Global Constraints

- Node.js `>=22`. TypeScript strict + `noUncheckedIndexedAccess` (inherited).
- **Zero magic numbers in the scoring engine:** every weight, threshold, tier edge, and band comes from the active `ScoringConfig`, never inline literals.
- **Partial-scoring rule:** conviction is renormalized over *available* sub-scores only; unavailable sub-scores are never scored as 0. Each result carries `completeness`.
- **Concentration is a gate only** (from M0) — never also a graded sub-score.
- **Narrative sub-score is available only when manually rated** for that token (`tokens.narrative_score` non-null).
- **Hard-fail semantics:** conviction is forced to 0 only when some gate === `'fail'` (an actual fail), NOT when a gate is `'unknown'` (unknowns are common in M0/M1 — lp/honeypot — and must not zero every token).
- **market multiplier = 1.0** in M1 (its feed doesn't exist yet).
- **Frontend never calls external APIs** — `apps/web` reads only its own API routes, which read Postgres.
- Every stored score records its `config_version`. `config_versions` rows are immutable; retuning = insert a new version.
- Secrets via env only (`DATABASE_URL`, `APP_PASSWORD`, `SESSION_SECRET`); never commit `.env`.
- `npm test` stays unit-only (integration excluded); DB/integration tests run via `npm run test:integration` (needs Postgres — deferred to the user, Docker unavailable in the build env).
- Auth: single-user. `APP_PASSWORD` (login password) + `SESSION_SECRET` (HMAC cookie signing). No user table.

---

## File Structure

**Created:**
- `packages/core/src/scoring/config.ts` — `ScoringConfig` type + `DEFAULT_V1_CONFIG` + `getActiveConfig()` loader
- `packages/core/src/scoring/score.ts` — pure `computeScore()` + component fns
- `packages/core/src/repo/scores.ts` — `insertScore()`
- `packages/core/src/queries/dashboard.ts` — ranked-list + token-detail queries
- `packages/core/src/db/seed.ts` — seed the `v1` config row
- `apps/workers/src/jobs/scorer.ts` — scorer job
- `apps/web/**` — Next.js app (scaffold, auth, API routes, dashboard, detail) — see Tasks 7–10 for the full file list
- Tests colocated per task; integration tests as `*.integration.test.ts`

**Modified:**
- `packages/core/src/db/schema.ts` — add `configVersions`, `scoreHistory`; add `narrativeNote`/`narrativeScore` to `tokens`
- `packages/core/src/index.ts` — export the new modules
- `apps/workers/src/orchestrator.ts` — wire the scorer after enrichment

**Not in M1** (later milestones): charts (M3), on-chain/whales + community sub-scores (M2+), market-context feed (M3), alerts/wallets/journal (M2/M4). Do not build these; the detail page shows labeled placeholders.

---

# PART A — Scoring backend (Tasks 1–6)

### Task 1: DB schema — config_versions, score_history, tokens narrative columns

**Files:**
- Modify: `packages/core/src/db/schema.ts`
- Modify: `packages/core/src/index.ts`
- Generate: `packages/core/drizzle/<new>.sql`

**Interfaces:**
- Produces tables `configVersions`, `scoreHistory`; `tokens` gains `narrativeNote`, `narrativeScore`.

- [ ] **Step 1: Add tables + columns to `packages/core/src/db/schema.ts`**

Add the two narrative columns to the existing `tokens` table definition (inside its column object, after `watchlist`):

```ts
  narrativeNote: text('narrative_note'),
  narrativeScore: doublePrecision('narrative_score'),
```

Append these two new tables at the end of the file:

```ts
export const configVersions = pgTable('config_versions', {
  version: text('version').primaryKey(),
  weightsThresholds: jsonb('weights_thresholds').notNull(),
  active: boolean('active').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const scoreHistory = pgTable('score_history', {
  id: serial('id').primaryKey(),
  tokenCa: text('token_ca').notNull().references(() => tokens.ca),
  ts: timestamp('ts', { withTimezone: true }).notNull(),
  conviction: doublePrecision('conviction').notNull(),
  subScores: jsonb('sub_scores').notNull(),
  availability: jsonb('availability').notNull(),
  completeness: jsonb('completeness').notNull(),
  gates: jsonb('gates').notNull(),
  marketMultiplier: doublePrecision('market_multiplier').notNull(),
  configVersion: text('config_version').notNull().references(() => configVersions.version),
}, (t) => ({
  byTokenTs: index('score_history_token_ts_idx').on(t.tokenCa, t.ts),
}));
```

- [ ] **Step 2: Export from `packages/core/src/index.ts` (append)**

```ts
export { configVersions, scoreHistory } from './db/schema.js';
```
(The `schema` namespace export already re-exports everything, but named exports keep imports terse.)

- [ ] **Step 3: Generate the migration**

Run: `npm run db:generate`
Expected: a new `packages/core/drizzle/000X_*.sql` adds `config_versions`, `score_history`, and the two `tokens` columns. Eyeball it: two `ALTER TABLE tokens ADD COLUMN`, two `CREATE TABLE`, one index, and the FKs (`score_history.token_ca→tokens.ca`, `score_history.config_version→config_versions.version`).

- [ ] **Step 4: Typecheck + commit**

Run: `npm run typecheck` (clean).
```bash
git add -A
git commit -m "feat(m1): add config_versions, score_history, tokens narrative columns"
```

> **USER-RUN (deferred, needs Docker):** `npm run db:migrate` to apply. Do not run here.

---

### Task 2: Scoring config module (types + DEFAULT_V1_CONFIG)

**Files:**
- Create: `packages/core/src/scoring/config.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/src/scoring/config.test.ts`

**Interfaces:**
- Produces: `ScoringConfig`, `SubScoreKey`, `DEFAULT_V1_CONFIG`, `tierScore`, `ageScore`.

- [ ] **Step 1: Write the failing test `packages/core/src/scoring/config.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { DEFAULT_V1_CONFIG, tierScore, ageScore } from './config.js';

describe('config invariants', () => {
  it('DEFAULT_V1_CONFIG weights sum to 90 (five sub-scores; market is a separate multiplier)', () => {
    const w = DEFAULT_V1_CONFIG.weights;
    expect(w.scan + w.structure + w.narrative + w.onchain + w.community).toBe(90);
  });
  it('marks scan/structure/narrative available and onchain/community unavailable in v1', () => {
    expect(DEFAULT_V1_CONFIG.available).toEqual({
      scan: true, structure: true, narrative: true, onchain: false, community: false,
    });
  });
  it('market multiplier is neutral (1.0) in v1', () => {
    expect(DEFAULT_V1_CONFIG.marketMultiplier).toBe(1);
  });
});

describe('tierScore', () => {
  const tiers = [{ min: 1, score: 100 }, { min: 0.5, score: 80 }, { min: 0, score: 20 }];
  it('returns the first tier whose min the value meets (descending)', () => {
    expect(tierScore(1.2, tiers)).toBe(100);
    expect(tierScore(0.7, tiers)).toBe(80);
    expect(tierScore(0.1, tiers)).toBe(20);
  });
});

describe('ageScore', () => {
  const bands = [{ maxHours: 1, score: 30 }, { maxHours: 72, score: 100 }, { maxHours: null, score: 40 }];
  it('picks the first band whose maxHours the age fits (null = catch-all)', () => {
    expect(ageScore(0.5, bands)).toBe(30);
    expect(ageScore(24, bands)).toBe(100);
    expect(ageScore(1000, bands)).toBe(40);
  });
});

describe('DEFAULT_V1_CONFIG shipped tier/age data', () => {
  const c = DEFAULT_V1_CONFIG;
  it('scores every volMcap tier boundary', () => {
    expect(tierScore(1.0, c.scan.volMcapTiers)).toBe(100);
    expect(tierScore(0.5, c.scan.volMcapTiers)).toBe(80);
    expect(tierScore(0.2, c.scan.volMcapTiers)).toBe(60);
    expect(tierScore(0.05, c.scan.volMcapTiers)).toBe(40);
    expect(tierScore(0, c.scan.volMcapTiers)).toBe(20);
  });
  it('scores liquidity + structure tier boundaries', () => {
    expect(tierScore(100_000, c.scan.liquidityTiers)).toBe(100);
    expect(tierScore(10_000, c.scan.liquidityTiers)).toBe(40);
    expect(tierScore(0.2, c.structure.liqMcapTiers)).toBe(100);
    expect(tierScore(0.02, c.structure.liqMcapTiers)).toBe(40);
  });
  it('scores shipped age bands', () => {
    expect(ageScore(0.5, c.scan.ageBands)).toBe(30);
    expect(ageScore(72, c.scan.ageBands)).toBe(100);
    expect(ageScore(720, c.scan.ageBands)).toBe(70);
    expect(ageScore(1000, c.scan.ageBands)).toBe(40);
  });
  it('tier arrays are strictly descending by min; ageBands end in a null catch-all', () => {
    const desc = (t: { min: number }[]) => t.every((x, i) => i === 0 || t[i - 1]!.min > x.min);
    expect(desc(c.scan.volMcapTiers)).toBe(true);
    expect(desc(c.scan.liquidityTiers)).toBe(true);
    expect(desc(c.structure.liqMcapTiers)).toBe(true);
    const b = c.scan.ageBands;
    for (let i = 0; i < b.length - 1; i++) expect(b[i]!.maxHours).not.toBeNull();
    expect(b[b.length - 1]!.maxHours).toBeNull();
  });
});
```

- [ ] **Step 2: Run it — expect FAIL** (`npx vitest run packages/core/src/scoring/config.test.ts`) → cannot find `./config.js`.

- [ ] **Step 3: Create `packages/core/src/scoring/config.ts`**

```ts
export type SubScoreKey = 'scan' | 'structure' | 'narrative' | 'onchain' | 'community';

export interface Tier { min: number; score: number }
export interface AgeBand { maxHours: number | null; score: number }

export interface ScoringConfig {
  version: string;
  weights: Record<SubScoreKey, number>;
  available: Record<SubScoreKey, boolean>;
  marketMultiplier: number;
  scan: {
    volMcapTiers: Tier[];
    liquidityTiers: Tier[];
    ageBands: AgeBand[];
  };
  structure: {
    liqMcapTiers: Tier[];
  };
}

export const DEFAULT_V1_CONFIG: ScoringConfig = {
  version: 'v1',
  weights: { scan: 15, structure: 15, narrative: 15, onchain: 35, community: 10 },
  available: { scan: true, structure: true, narrative: true, onchain: false, community: false },
  marketMultiplier: 1,
  scan: {
    volMcapTiers: [
      { min: 1.0, score: 100 }, { min: 0.5, score: 80 }, { min: 0.2, score: 60 },
      { min: 0.05, score: 40 }, { min: 0, score: 20 },
    ],
    liquidityTiers: [
      { min: 100_000, score: 100 }, { min: 50_000, score: 80 }, { min: 20_000, score: 60 },
      { min: 10_000, score: 40 }, { min: 0, score: 20 },
    ],
    ageBands: [
      { maxHours: 1, score: 30 },      // too new = risky
      { maxHours: 72, score: 100 },    // sweet spot 1h–3d
      { maxHours: 720, score: 70 },    // up to ~30d
      { maxHours: null, score: 40 },   // older
    ],
  },
  structure: {
    liqMcapTiers: [
      { min: 0.2, score: 100 }, { min: 0.1, score: 80 }, { min: 0.05, score: 60 },
      { min: 0.02, score: 40 }, { min: 0, score: 20 },
    ],
  },
};

/** First tier (descending by min) whose min the value meets; 0 if none. */
export function tierScore(value: number, tiers: Tier[]): number {
  for (const t of tiers) if (value >= t.min) return t.score;
  return 0;
}

/** First band whose maxHours the age fits; `maxHours: null` is the catch-all. */
export function ageScore(ageHours: number, bands: AgeBand[]): number {
  for (const b of bands) if (b.maxHours === null || ageHours <= b.maxHours) return b.score;
  return 0;
}
```

- [ ] **Step 4: Run the test — expect PASS** (config tests). Then `npm test` (full unit suite) + `npm run typecheck` clean.

- [ ] **Step 5: Export from `packages/core/src/index.ts` (append)**

```ts
export {
  DEFAULT_V1_CONFIG, tierScore, ageScore,
  type ScoringConfig, type SubScoreKey, type Tier, type AgeBand,
} from './scoring/config.js';
```

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(m1): add versioned scoring config with tier/age helpers"
```

---

### Task 3: Pure scoring engine (`computeScore`)

The crown jewel — pure, deterministic, fully unit-tested. TDD.

**Files:**
- Create: `packages/core/src/scoring/score.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/src/scoring/score.test.ts`

**Interfaces:**
- Consumes: `ScoringConfig`, `SubScoreKey`, `tierScore`, `ageScore` (Task 2); `GateResult` (M0 `scoring/gates.ts`).
- Produces:
  - `interface ScoreSnapshotInput { mcap: number|null; liquidityUsd: number|null; volume24h: number|null }`
  - `interface ScoreInput { snapshot: ScoreSnapshotInput; ageHours: number|null; gate: GateResult; narrativeScore: number|null }`
  - `interface ScoreResult { conviction: number; subScores: Partial<Record<SubScoreKey,number>>; availability: Record<SubScoreKey,boolean>; completeness: { active: number; total: number; pending: SubScoreKey[] }; marketMultiplier: number; gates: GateResult['gates']; hardFail: boolean; configVersion: string }`
  - `function scanScore(s: ScoreSnapshotInput, ageHours: number|null, cfg: ScoringConfig): number|null`
  - `function structureScore(s: ScoreSnapshotInput, cfg: ScoringConfig): number|null`
  - `function computeScore(input: ScoreInput, cfg: ScoringConfig): ScoreResult`

- [ ] **Step 1: Write the failing test `packages/core/src/scoring/score.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { computeScore, scanScore, structureScore } from './score.js';
import { DEFAULT_V1_CONFIG } from './config.js';
import type { GateResult } from './gates.js';

const cfg = DEFAULT_V1_CONFIG;

// helper: a gate result with no fails and no unknowns (all pass)
const gatePass: GateResult = {
  passed: true, complete: true,
  gates: { lp: 'pass', mint: 'pass', freeze: 'pass', honeypot: 'pass', supplyConcentration: 'pass' },
  failReasons: [], top10HolderPct: 10,
};
const gateUnknown: GateResult = {
  passed: false, complete: false,
  gates: { lp: 'unknown', mint: 'pass', freeze: 'pass', honeypot: 'unknown', supplyConcentration: 'pass' },
  failReasons: [], top10HolderPct: 10,
};
const gateFail: GateResult = {
  passed: false, complete: false,
  gates: { lp: 'pass', mint: 'fail', freeze: 'pass', honeypot: 'unknown', supplyConcentration: 'pass' },
  failReasons: ['mint authority not revoked'], top10HolderPct: 10,
};

const richSnap = { mcap: 1_000_000, liquidityUsd: 120_000, volume24h: 1_200_000 };

describe('scanScore / structureScore', () => {
  it('scanScore averages vol/mcap, liquidity, and age components', () => {
    // vol/mcap = 1.2 -> 100; liq 120k -> 100; age 24h -> 100 => mean 100
    expect(scanScore(richSnap, 24, cfg)).toBe(100);
  });
  it('scanScore returns null when no component input is available', () => {
    expect(scanScore({ mcap: null, liquidityUsd: null, volume24h: null }, null, cfg)).toBeNull();
  });
  it('structureScore tiers liquidity/mcap ratio', () => {
    // 120k / 1M = 0.12 -> 80
    expect(structureScore(richSnap, cfg)).toBe(80);
  });
  it('structureScore returns null when mcap missing', () => {
    expect(structureScore({ mcap: null, liquidityUsd: 1, volume24h: 1 }, cfg)).toBeNull();
  });
});

describe('computeScore', () => {
  it('renormalizes over available sub-scores (unrated narrative excluded)', () => {
    const r = computeScore({ snapshot: richSnap, ageHours: 24, gate: gateUnknown, narrativeScore: null }, cfg);
    // scan=100 (w15), structure=80 (w15); narrative unrated -> excluded
    // raw = (100*15 + 80*15) / (15+15) = 90 ; multiplier 1 => 90
    expect(r.conviction).toBe(90);
    expect(r.availability).toMatchObject({ scan: true, structure: true, narrative: false });
    expect(r.completeness).toEqual({ active: 2, total: 5, pending: ['narrative', 'onchain', 'community'] });
    expect(r.hardFail).toBe(false);
  });

  it('includes narrative when rated, changing the renormalized conviction', () => {
    const r = computeScore({ snapshot: richSnap, ageHours: 24, gate: gateUnknown, narrativeScore: 60 }, cfg);
    // (100*15 + 80*15 + 60*15) / (45) = 80
    expect(r.conviction).toBe(80);
    expect(r.completeness.active).toBe(3);
    expect(r.subScores.narrative).toBe(60);
  });

  it('unknown gates do NOT zero the score', () => {
    const r = computeScore({ snapshot: richSnap, ageHours: 24, gate: gateUnknown, narrativeScore: null }, cfg);
    expect(r.conviction).toBeGreaterThan(0);
  });

  it('any gate FAIL forces conviction to 0 and sets hardFail', () => {
    const r = computeScore({ snapshot: richSnap, ageHours: 24, gate: gateFail, narrativeScore: 90 }, cfg);
    expect(r.conviction).toBe(0);
    expect(r.hardFail).toBe(true);
  });

  it('conviction is 0 when no sub-score is available', () => {
    const r = computeScore(
      { snapshot: { mcap: null, liquidityUsd: null, volume24h: null }, ageHours: null, gate: gatePass, narrativeScore: null },
      cfg,
    );
    expect(r.conviction).toBe(0);
    expect(r.completeness.active).toBe(0);
  });

  it('stamps the config version', () => {
    const r = computeScore({ snapshot: richSnap, ageHours: 24, gate: gatePass, narrativeScore: null }, cfg);
    expect(r.configVersion).toBe('v1');
    expect(r.marketMultiplier).toBe(1);
  });
});

describe('computeScore — multiplier + edge coverage', () => {
  it('applies marketMultiplier > 1 and clamps to 100', () => {
    const boosted = { ...cfg, marketMultiplier: 1.5 };
    const r = computeScore({ snapshot: richSnap, ageHours: 24, gate: gateUnknown, narrativeScore: null }, boosted);
    // raw 90 * 1.5 = 135 -> clamped to 100
    expect(r.conviction).toBe(100);
    expect(r.marketMultiplier).toBe(1.5);
  });
  it('applies marketMultiplier < 1 as a proportional drag', () => {
    const bear = { ...cfg, marketMultiplier: 0.5 };
    const r = computeScore({ snapshot: richSnap, ageHours: 24, gate: gateUnknown, narrativeScore: null }, bear);
    expect(r.conviction).toBe(45); // 90 * 0.5
  });
  it('an available sub-score of exactly 0 still counts (not treated as unavailable)', () => {
    const strict = { ...cfg, structure: { liqMcapTiers: [{ min: 0.5, score: 80 }] } };
    // structure ratio 0.12 < 0.5 -> tierScore 0 (available, value 0); scan still 100
    const r = computeScore({ snapshot: richSnap, ageHours: 24, gate: gateUnknown, narrativeScore: null }, strict);
    expect(r.availability.structure).toBe(true);
    expect(r.subScores.structure).toBe(0);
    expect(r.conviction).toBe(50); // (100*15 + 0*15) / 30
  });
});

describe('scanScore — partial component availability', () => {
  it('averages only the available components (liquidity only)', () => {
    // only liquidity 120k -> 100; mcap/vol absent, age null => mean [100] = 100
    expect(scanScore({ mcap: null, liquidityUsd: 120_000, volume24h: null }, null, cfg)).toBe(100);
  });
  it('averages two available components (liquidity + age)', () => {
    // liquidity 10k -> 40; age 24h -> 100; vol/mcap absent (mcap null) => mean [40,100] = 70
    expect(scanScore({ mcap: null, liquidityUsd: 10_000, volume24h: 500 }, 24, cfg)).toBe(70);
  });
});
```

- [ ] **Step 2: Run it — expect FAIL** (`npx vitest run packages/core/src/scoring/score.test.ts`).

- [ ] **Step 3: Create `packages/core/src/scoring/score.ts`**

```ts
import { tierScore, ageScore, type ScoringConfig, type SubScoreKey } from './config.js';
import type { GateResult } from './gates.js';

export interface ScoreSnapshotInput {
  mcap: number | null;
  liquidityUsd: number | null;
  volume24h: number | null;
}

export interface ScoreInput {
  snapshot: ScoreSnapshotInput;
  ageHours: number | null;
  gate: GateResult;
  narrativeScore: number | null;
}

export interface ScoreResult {
  conviction: number;
  subScores: Partial<Record<SubScoreKey, number>>;
  availability: Record<SubScoreKey, boolean>;
  completeness: { active: number; total: number; pending: SubScoreKey[] };
  marketMultiplier: number;
  gates: GateResult['gates'];
  hardFail: boolean;
  configVersion: string;
}

const ALL_KEYS: SubScoreKey[] = ['scan', 'structure', 'narrative', 'onchain', 'community'];

export function scanScore(s: ScoreSnapshotInput, ageHours: number | null, cfg: ScoringConfig): number | null {
  const comps: number[] = [];
  if (s.mcap != null && s.mcap > 0 && s.volume24h != null) {
    comps.push(tierScore(s.volume24h / s.mcap, cfg.scan.volMcapTiers));
  }
  if (s.liquidityUsd != null) {
    comps.push(tierScore(s.liquidityUsd, cfg.scan.liquidityTiers));
  }
  if (ageHours != null) {
    comps.push(ageScore(ageHours, cfg.scan.ageBands));
  }
  if (comps.length === 0) return null;
  return comps.reduce((a, b) => a + b, 0) / comps.length;
}

export function structureScore(s: ScoreSnapshotInput, cfg: ScoringConfig): number | null {
  if (s.liquidityUsd == null || s.mcap == null || s.mcap <= 0) return null;
  return tierScore(s.liquidityUsd / s.mcap, cfg.structure.liqMcapTiers);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function computeScore(input: ScoreInput, cfg: ScoringConfig): ScoreResult {
  const hardFail = Object.values(input.gate.gates).includes('fail');

  const subScores: Partial<Record<SubScoreKey, number>> = {};
  const availability: Record<SubScoreKey, boolean> = {
    scan: false, structure: false, narrative: false, onchain: false, community: false,
  };

  if (cfg.available.scan) {
    const v = scanScore(input.snapshot, input.ageHours, cfg);
    if (v !== null) { subScores.scan = v; availability.scan = true; }
  }
  if (cfg.available.structure) {
    const v = structureScore(input.snapshot, cfg);
    if (v !== null) { subScores.structure = v; availability.structure = true; }
  }
  if (cfg.available.narrative && input.narrativeScore != null) {
    subScores.narrative = input.narrativeScore; availability.narrative = true;
  }
  // onchain + community stay unavailable in v1 (cfg.available.* === false)

  const activeKeys = ALL_KEYS.filter((k) => availability[k]);
  const availableWeightSum = activeKeys.reduce((s, k) => s + cfg.weights[k], 0);

  let conviction = 0;
  if (!hardFail && availableWeightSum > 0) {
    const raw = activeKeys.reduce((s, k) => s + (subScores[k] as number) * cfg.weights[k], 0) / availableWeightSum;
    conviction = clamp(raw * cfg.marketMultiplier, 0, 100);
  }

  const pending = ALL_KEYS.filter((k) => !availability[k]);
  return {
    conviction,
    subScores,
    availability,
    completeness: { active: activeKeys.length, total: ALL_KEYS.length, pending },
    marketMultiplier: cfg.marketMultiplier,
    gates: input.gate.gates,
    hardFail,
    configVersion: cfg.version,
  };
}
```

- [ ] **Step 4: Run the test — expect PASS** (all cases). Then `npm test` + `npm run typecheck` clean.

- [ ] **Step 5: Export from `packages/core/src/index.ts` (append)**

```ts
export {
  computeScore, scanScore, structureScore,
  type ScoreInput, type ScoreResult, type ScoreSnapshotInput,
} from './scoring/score.js';
```

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat(m1): add pure renormalized scoring engine with completeness"
```

---

### Task 4: Config loader + seed script

**Files:**
- Create: `packages/core/src/db/seed.ts`
- Modify: `packages/core/src/scoring/config.ts` (add `getActiveConfig`)
- Modify: `packages/core/src/index.ts`, `packages/core/package.json` (seed script)
- Test: `packages/core/src/scoring/config.integration.test.ts`

**Interfaces:**
- Produces: `getActiveConfig(): Promise<ScoringConfig>` (reads the active `config_versions` row, falls back to `DEFAULT_V1_CONFIG`, cached); `seedConfig()` (idempotent insert of `v1`).

- [ ] **Step 1: Add `getActiveConfig` to `packages/core/src/scoring/config.ts` (append)**

```ts
import { getDb } from '../db/client.js';
import { configVersions } from '../db/schema.js';
import { eq } from 'drizzle-orm';

let cached: ScoringConfig | null = null;

/** Load the active config row; fall back to DEFAULT_V1_CONFIG. Cached per process. */
export async function getActiveConfig(): Promise<ScoringConfig> {
  if (cached) return cached;
  const rows = await getDb().select().from(configVersions).where(eq(configVersions.active, true)).limit(1);
  cached = (rows[0]?.weightsThresholds as ScoringConfig | undefined) ?? DEFAULT_V1_CONFIG;
  return cached;
}

/** Test-only: reset the process cache. */
export function __resetConfigCache(): void { cached = null; }
```

- [ ] **Step 2: Create `packages/core/src/db/seed.ts`**

```ts
import { getDb, closeDb } from './client.js';
import { configVersions } from './schema.js';
import { DEFAULT_V1_CONFIG } from '../scoring/config.js';

/** Idempotently insert the v1 config as the active version. */
export async function seedConfig(): Promise<void> {
  await getDb()
    .insert(configVersions)
    .values({ version: DEFAULT_V1_CONFIG.version, weightsThresholds: DEFAULT_V1_CONFIG, active: true })
    .onConflictDoUpdate({
      target: configVersions.version,
      set: { weightsThresholds: DEFAULT_V1_CONFIG, active: true },
    });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seedConfig()
    .then(async () => { console.log('seeded config v1'); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
```

- [ ] **Step 3: Add a seed script to `packages/core/package.json` scripts**

```json
    "db:seed": "tsx src/db/seed.ts"
```
And add a root passthrough in root `package.json` scripts: `"db:seed": "npm -w @scanner/core run db:seed"`.

- [ ] **Step 4: Export from `packages/core/src/index.ts` (append)**

```ts
export { getActiveConfig, __resetConfigCache } from './scoring/config.js';
export { seedConfig } from './db/seed.js';
```

- [ ] **Step 5: Write the integration test `packages/core/src/scoring/config.integration.test.ts`** (DO NOT run — needs Postgres)

```ts
import { describe, it, expect, afterAll, beforeEach } from 'vitest';
import { getDb, closeDb } from '../db/client.js';
import { configVersions } from '../db/schema.js';
import { getActiveConfig, __resetConfigCache, DEFAULT_V1_CONFIG } from './config.js';
import { seedConfig } from '../db/seed.js';
import { eq } from 'drizzle-orm';

describe('getActiveConfig (requires Postgres + migrations)', () => {
  beforeEach(() => __resetConfigCache());
  afterAll(async () => {
    await getDb().delete(configVersions).where(eq(configVersions.version, 'v1'));
    await closeDb();
  });

  it('falls back to DEFAULT_V1_CONFIG when no active row exists', async () => {
    await getDb().delete(configVersions).where(eq(configVersions.version, 'v1'));
    __resetConfigCache();
    const cfg = await getActiveConfig();
    expect(cfg.version).toBe('v1');
    expect(cfg.weights).toEqual(DEFAULT_V1_CONFIG.weights);
  });

  it('reads the seeded active row', async () => {
    await seedConfig();
    __resetConfigCache();
    const cfg = await getActiveConfig();
    expect(cfg.version).toBe('v1');
    expect(cfg.available.onchain).toBe(false);
  });
});
```

- [ ] **Step 6: Typecheck + `npm test` (unit only; integration excluded) + commit**

Run: `npm run typecheck` (clean), `npm test` (green).
```bash
git add -A
git commit -m "feat(m1): add active-config loader and v1 seed script"
```

> **USER-RUN (deferred):** `npm run db:seed` (after migrate) and `npm run test:integration` for `config.integration.test.ts`.

---

### Task 5: Score persistence + dashboard queries

**Files:**
- Create: `packages/core/src/repo/scores.ts`, `packages/core/src/queries/dashboard.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/src/queries/dashboard.integration.test.ts`

**Interfaces:**
- Consumes: `getDb`, schema, `ScoreResult` (Task 3).
- Produces:
  - `insertScore(tokenCa: string, ts: Date, r: ScoreResult): Promise<void>`
  - `interface DashboardRow { ca: string; name: string; symbol: string; pairCreatedAt: Date|null; firstSeenAt: Date; watchlist: boolean; priceUsd: number|null; mcap: number|null; liquidityUsd: number|null; volume24h: number|null; snapshotTs: Date|null; conviction: number|null; subScores: Record<string,number>|null; completeness: unknown|null; scoreTs: Date|null; safetyPassed: boolean|null; failReasons: string[]; safetyTs: Date|null }`
  - `dashboardRows(): Promise<DashboardRow[]>` — latest snapshot + latest score + latest safety per token, joined to identity
  - `tokenDetail(ca: string): Promise<DashboardRow | null>`

- [ ] **Step 1: Create `packages/core/src/repo/scores.ts`**

```ts
import { getDb } from '../db/client.js';
import { scoreHistory } from '../db/schema.js';
import type { ScoreResult } from '../scoring/score.js';

export async function insertScore(tokenCa: string, ts: Date, r: ScoreResult): Promise<void> {
  await getDb().insert(scoreHistory).values({
    tokenCa,
    ts,
    conviction: r.conviction,
    subScores: r.subScores,
    availability: r.availability,
    completeness: r.completeness,
    gates: r.gates,
    marketMultiplier: r.marketMultiplier,
    configVersion: r.configVersion,
  });
}
```

- [ ] **Step 2: Create `packages/core/src/queries/dashboard.ts`**

```ts
import { sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';

export interface DashboardRow {
  ca: string; name: string; symbol: string;
  pairCreatedAt: Date | null; firstSeenAt: Date; watchlist: boolean;
  narrativeNote: string | null; narrativeScore: number | null;
  priceUsd: number | null; mcap: number | null; liquidityUsd: number | null; volume24h: number | null;
  snapshotTs: Date | null;
  conviction: number | null; subScores: Record<string, number> | null; availability: unknown | null;
  completeness: unknown | null; gates: unknown | null; scoreTs: Date | null;
  safetyPassed: boolean | null; failReasons: string[]; top10HolderPct: number | null; safetyTs: Date | null;
}

// Correlated-subquery joins: latest snapshot, latest score, latest safety per token.
const BASE = sql`
  SELECT
    t.ca, t.name, t.symbol, t.pair_created_at AS "pairCreatedAt", t.first_seen_at AS "firstSeenAt",
    t.watchlist, t.narrative_note AS "narrativeNote", t.narrative_score AS "narrativeScore",
    sn.price_usd AS "priceUsd", sn.mcap, sn.liquidity_usd AS "liquidityUsd", sn.volume_24h AS "volume24h",
    sn.ts AS "snapshotTs",
    sc.conviction, sc.sub_scores AS "subScores", sc.availability, sc.completeness, sc.gates, sc.ts AS "scoreTs",
    sf.passed AS "safetyPassed", sf.fail_reasons AS "failReasons", sf.top10_holder_pct AS "top10HolderPct",
    sf.ts AS "safetyTs"
  FROM tokens t
  LEFT JOIN LATERAL (
    SELECT * FROM token_snapshots s WHERE s.token_ca = t.ca ORDER BY s.ts DESC LIMIT 1
  ) sn ON true
  LEFT JOIN LATERAL (
    SELECT * FROM score_history h WHERE h.token_ca = t.ca ORDER BY h.ts DESC LIMIT 1
  ) sc ON true
  LEFT JOIN LATERAL (
    SELECT * FROM safety_checks f WHERE f.token_ca = t.ca ORDER BY f.ts DESC LIMIT 1
  ) sf ON true
`;

function mapRow(r: any): DashboardRow {
  return {
    ...r,
    pairCreatedAt: r.pairCreatedAt ? new Date(r.pairCreatedAt) : null,
    firstSeenAt: new Date(r.firstSeenAt),
    snapshotTs: r.snapshotTs ? new Date(r.snapshotTs) : null,
    scoreTs: r.scoreTs ? new Date(r.scoreTs) : null,
    safetyTs: r.safetyTs ? new Date(r.safetyTs) : null,
    failReasons: r.failReasons ?? [],
  };
}

export async function dashboardRows(): Promise<DashboardRow[]> {
  const rows = await getDb().execute(sql`${BASE} ORDER BY sc.conviction DESC NULLS LAST`);
  return (rows as unknown as any[]).map(mapRow);
}

export async function tokenDetail(ca: string): Promise<DashboardRow | null> {
  const rows = await getDb().execute(sql`${BASE} WHERE t.ca = ${ca} LIMIT 1`);
  const arr = rows as unknown as any[];
  return arr[0] ? mapRow(arr[0]) : null;
}
```

- [ ] **Step 3: Export from `packages/core/src/index.ts` (append)**

```ts
export { insertScore } from './repo/scores.js';
export { dashboardRows, tokenDetail, type DashboardRow } from './queries/dashboard.js';
```

- [ ] **Step 4: Write the integration test `packages/core/src/queries/dashboard.integration.test.ts`** (DO NOT run — needs Postgres)

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { getDb, closeDb } from '../db/client.js';
import { tokens, tokenSnapshots, safetyChecks } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { dashboardRows, tokenDetail } from './dashboard.js';
import { insertScore } from '../repo/scores.js';
import { seedConfig } from '../db/seed.js';
import { computeScore } from '../scoring/score.js';
import { DEFAULT_V1_CONFIG } from '../scoring/config.js';

const ca = 'DASH_CA_1';
const ts = new Date('2026-07-30T00:00:00Z');

describe('dashboard queries (requires Postgres + migrations)', () => {
  beforeAll(async () => {
    await seedConfig();
    const db = getDb();
    await db.delete(tokens).where(eq(tokens.ca, ca));
    await db.insert(tokens).values({ ca, name: 'Dash', symbol: 'DSH' });
    await db.insert(tokenSnapshots).values({
      tokenCa: ca, ts, priceUsd: 1, mcap: 1_000_000, liquidityUsd: 120_000, volume24h: 1_200_000, source: 'dexscreener',
    });
    await db.insert(safetyChecks).values({
      tokenCa: ca, ts, lpLockedOrBurned: 'unknown', mintRevoked: 'pass', freezeRevoked: 'pass',
      honeypot: 'unknown', supplyConcentration: 'pass', top10HolderPct: 10, passed: false, failReasons: [],
    });
    const r = computeScore(
      { snapshot: { mcap: 1_000_000, liquidityUsd: 120_000, volume24h: 1_200_000 }, ageHours: 24,
        gate: { passed: false, complete: false, gates: { lp: 'unknown', mint: 'pass', freeze: 'pass', honeypot: 'unknown', supplyConcentration: 'pass' }, failReasons: [], top10HolderPct: 10 },
        narrativeScore: null },
      DEFAULT_V1_CONFIG,
    );
    await insertScore(ca, ts, r);
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(safetyChecks).where(eq(safetyChecks.tokenCa, ca));
    await db.delete(tokenSnapshots).where(eq(tokenSnapshots.tokenCa, ca));
    // score_history has FK to tokens; delete via cascade-safe order handled by test DB or manual:
    await getDb().execute(sql`DELETE FROM score_history WHERE token_ca = ${ca}`);
    await db.delete(tokens).where(eq(tokens.ca, ca));
    await closeDb();
  });

  it('returns a joined row with the latest score + snapshot + safety', async () => {
    const row = await tokenDetail(ca);
    expect(row).not.toBeNull();
    expect(row!.conviction).toBe(90);
    expect(row!.mcap).toBe(1_000_000);
    expect(row!.safetyPassed).toBe(false);
  });

  it('dashboardRows includes the token ordered by conviction', async () => {
    const rows = (await dashboardRows()).filter((r) => r.ca === ca);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.conviction).toBe(90);
  });
});
```
(Add `import { sql } from 'drizzle-orm';` at the top of the test.)

- [ ] **Step 5: Typecheck + `npm test` + commit**

```bash
git add -A
git commit -m "feat(m1): add score persistence and dashboard/detail queries"
```

> **USER-RUN (deferred):** `npm run test:integration` for `dashboard.integration.test.ts`.

---

### Task 6: Scorer job + orchestrator wiring

**Files:**
- Create: `apps/workers/src/jobs/scorer.ts`
- Modify: `apps/workers/src/orchestrator.ts`
- Test: `apps/workers/src/jobs/scorer.test.ts`

**Interfaces:**
- Consumes: `getActiveConfig`, `computeScore`, `insertScore`, plus latest snapshot/safety/token reads.
- Produces: `runScoringOnce(cas: string[]): Promise<{ scored: number; gatedZero: number; errors: number }>`

- [ ] **Step 1: Add a helper to `packages/core/src/queries/dashboard.ts` for per-token scoring input** (append)

```ts
export interface ScoringInputRow {
  ca: string; ageHours: number | null;
  mcap: number | null; liquidityUsd: number | null; volume24h: number | null;
  narrativeScore: number | null;
  lp: string; mint: string; freeze: string; honeypot: string; supplyConcentration: string;
  top10HolderPct: number | null; safetyPassed: boolean | null; failReasons: string[];
}

export async function scoringInput(ca: string): Promise<ScoringInputRow | null> {
  const rows = await getDb().execute(sql`
    SELECT
      t.ca,
      EXTRACT(EPOCH FROM (now() - COALESCE(t.pair_created_at, t.first_seen_at))) / 3600.0 AS "ageHours",
      sn.mcap, sn.liquidity_usd AS "liquidityUsd", sn.volume_24h AS "volume24h",
      t.narrative_score AS "narrativeScore",
      sf.lp_locked_or_burned AS lp, sf.mint_revoked AS mint, sf.freeze_revoked AS freeze,
      sf.honeypot, sf.supply_concentration AS "supplyConcentration",
      sf.top10_holder_pct AS "top10HolderPct", sf.passed AS "safetyPassed", sf.fail_reasons AS "failReasons"
    FROM tokens t
    LEFT JOIN LATERAL (SELECT * FROM token_snapshots s WHERE s.token_ca=t.ca ORDER BY s.ts DESC LIMIT 1) sn ON true
    LEFT JOIN LATERAL (SELECT * FROM safety_checks f WHERE f.token_ca=t.ca ORDER BY f.ts DESC LIMIT 1) sf ON true
    WHERE t.ca = ${ca} LIMIT 1
  `);
  const r = (rows as unknown as any[])[0];
  if (!r) return null;
  return {
    ...r,
    ageHours: r.ageHours != null ? Number(r.ageHours) : null,
    // No safety row yet (scorer runs more often than enrichment): every gate
    // is 'unknown', never null — score_history.gates must stay a valid GateStatus.
    lp: r.lp ?? 'unknown',
    mint: r.mint ?? 'unknown',
    freeze: r.freeze ?? 'unknown',
    honeypot: r.honeypot ?? 'unknown',
    supplyConcentration: r.supplyConcentration ?? 'unknown',
    failReasons: r.failReasons ?? [],
  };
}
```
Export it: add `scoringInput, type ScoringInputRow` to the dashboard export line in `index.ts`.

- [ ] **Step 2: Write the failing test `apps/workers/src/jobs/scorer.test.ts`**

```ts
import { describe, it, expect, vi } from 'vitest';
import { runScoringOnce } from './scorer.js';
import { DEFAULT_V1_CONFIG } from '@scanner/core';

vi.mock('@scanner/core', async (orig) => {
  const actual = await orig<typeof import('@scanner/core')>();
  return {
    ...actual,
    getActiveConfig: vi.fn(async () => actual.DEFAULT_V1_CONFIG),
    insertScore: vi.fn(async () => {}),
    scoringInput: vi.fn(async (ca: string) =>
      ca === 'MISSING'
        ? null
        : {
            ca, ageHours: 24, mcap: 1_000_000, liquidityUsd: 120_000, volume24h: 1_200_000,
            narrativeScore: null,
            lp: 'unknown', mint: ca === 'FAILS' ? 'fail' : 'pass', freeze: 'pass',
            honeypot: 'unknown', supplyConcentration: 'pass',
            top10HolderPct: 10, safetyPassed: false, failReasons: ca === 'FAILS' ? ['mint authority not revoked'] : [],
          },
    ),
  };
});

describe('runScoringOnce', () => {
  it('scores tokens, counts gatedZero for hard-failed, skips missing', async () => {
    const res = await runScoringOnce(['GOOD', 'FAILS', 'MISSING']);
    expect(res.scored).toBe(2);     // GOOD + FAILS both produce a score row
    expect(res.gatedZero).toBe(1);  // FAILS -> conviction 0
    expect(res.errors).toBe(0);
  });
});
```

- [ ] **Step 3: Run it — expect FAIL** (`npx vitest run apps/workers/src/jobs/scorer.test.ts`).

- [ ] **Step 4: Create `apps/workers/src/jobs/scorer.ts`**

```ts
import {
  getActiveConfig, scoringInput, insertScore, computeScore, getEnv,
  type GateStatus,
} from '@scanner/core';

export async function runScoringOnce(cas: string[]): Promise<{ scored: number; gatedZero: number; errors: number }> {
  let scored = 0, gatedZero = 0, errors = 0;
  const cfg = await getActiveConfig();
  const now = new Date();
  for (const ca of cas) {
    try {
      const input = await scoringInput(ca);
      if (!input) continue; // nothing to score yet
      const gate = {
        gates: {
          lp: input.lp as GateStatus, mint: input.mint as GateStatus, freeze: input.freeze as GateStatus,
          honeypot: input.honeypot as GateStatus, supplyConcentration: input.supplyConcentration as GateStatus,
        },
        passed: input.safetyPassed ?? false,
        complete: false,
        failReasons: input.failReasons,
        top10HolderPct: input.top10HolderPct,
      };
      const r = computeScore(
        { snapshot: { mcap: input.mcap, liquidityUsd: input.liquidityUsd, volume24h: input.volume24h },
          ageHours: input.ageHours, gate, narrativeScore: input.narrativeScore },
        cfg,
      );
      await insertScore(ca, now, r);
      scored++;
      if (r.hardFail || r.conviction === 0) gatedZero++;
    } catch (e) {
      errors++;
      console.error(`scoring failed for ${ca}:`, (e as Error).message);
    }
  }
  return { scored, gatedZero, errors };
}

function seedCas(): string[] {
  return (process.env.DISCOVERY_SEED_CAS ?? '').split(',').map((s) => s.trim()).filter(Boolean);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  getEnv();
  const { closeDb } = await import('@scanner/core');
  runScoringOnce(seedCas())
    .then(async (r) => { console.log('scoring', r); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
```
Note: this needs `GateStatus` exported from `@scanner/core` — it already is (M0 Task 5 exported it).

- [ ] **Step 5: Wire the scorer into `apps/workers/src/orchestrator.ts`**

Add an import and a scoring interval. Near the other interval constants add:
```ts
const SCORING_INTERVAL_MS = 120_000; // 2min, after enrichment
```
Add the import at the top: `import { runScoringOnce } from './jobs/scorer.js';`
Add a `let nextScoring: Date | null = null;` alongside the other `next*` vars, and inside `tick()` after the enrichment block:
```ts
      if (dueNow(nextScoring, now)) {
        const r = await runScoringOnce(cas);
        console.log(new Date().toISOString(), 'scoring', r);
        nextScoring = computeNextRun(now, SCORING_INTERVAL_MS, now);
      }
```

- [ ] **Step 6: Run the test — expect PASS**, then `npm test` + `npm run typecheck` clean.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat(m1): add scorer job and wire it into the orchestrator"
```

> **USER-RUN (deferred):** after migrate + seed, the live `npm run orchestrator` now also writes `score_history`.

---

# PART B — Web app (Tasks 7–10)

> **Verification note for Part B:** the build environment has no Docker and cannot run a live Next.js server against Postgres. So for Tasks 7–10, in-agent verification = the **session unit test** (`npm test`) + **web typecheck** (`npm run typecheck:web`, added in Task 7) + a **best-effort `next build`** where it doesn't require DB. Running the app, the API routes, and the pages against real data is **deferred to the user** (needs `docker compose up`, migrate, seed, and `HELIUS_API_KEY`). Every task's report must state which steps were deferred.

### Task 7: `apps/web` scaffold + session auth + login

**Files:**
- Create: `apps/web/package.json`, `apps/web/next.config.mjs`, `apps/web/tsconfig.json`, `apps/web/next-env.d.ts`, `apps/web/postcss.config.mjs`, `apps/web/tailwind.config.ts`, `apps/web/app/globals.css`, `apps/web/app/layout.tsx`, `apps/web/src/lib/session.ts`, `apps/web/src/lib/webenv.ts`, `apps/web/middleware.ts`, `apps/web/app/login/page.tsx`, `apps/web/app/api/auth/login/route.ts`, `apps/web/app/api/auth/logout/route.ts`
- Modify: root `package.json` (add `typecheck:web` + `dev:web` scripts)
- Test: `apps/web/src/lib/session.test.ts`

**Interfaces:**
- Produces edge-safe (Web Crypto) `signSession`/`verifySession`, `SESSION_COOKIE`, `SESSION_PAYLOAD`; auth middleware; login page + login/logout API.

- [ ] **Step 1: Write the failing session test `apps/web/src/lib/session.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { signSession, verifySession, SESSION_PAYLOAD } from './session.js';

const secret = 'test-secret-value';

describe('session sign/verify (Web Crypto, edge-safe)', () => {
  it('a freshly signed token verifies', async () => {
    const token = await signSession(SESSION_PAYLOAD, secret);
    expect(await verifySession(token, secret)).toBe(true);
  });
  it('a tampered payload fails', async () => {
    const token = await signSession(SESSION_PAYLOAD, secret);
    const tampered = 'evil' + token.slice(4);
    expect(await verifySession(tampered, secret)).toBe(false);
  });
  it('a wrong secret fails', async () => {
    const token = await signSession(SESSION_PAYLOAD, secret);
    expect(await verifySession(token, 'other-secret')).toBe(false);
  });
  it('undefined / malformed tokens fail', async () => {
    expect(await verifySession(undefined, secret)).toBe(false);
    expect(await verifySession('nodot', secret)).toBe(false);
  });
});
```

- [ ] **Step 2: Run it — expect FAIL** (`npx vitest run apps/web/src/lib/session.test.ts`).

- [ ] **Step 3: Create `apps/web/src/lib/session.ts`** (Web Crypto — works in both Next edge middleware and node route handlers)

```ts
export const SESSION_COOKIE = 'scanner_session';
export const SESSION_PAYLOAD = 'authed';

const enc = new TextEncoder();

function toB64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function hmac(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return toB64url(new Uint8Array(sig));
}

export async function signSession(payload: string, secret: string): Promise<string> {
  return `${payload}.${await hmac(payload, secret)}`;
}

export async function verifySession(token: string | undefined, secret: string): Promise<boolean> {
  if (!token) return false;
  const idx = token.lastIndexOf('.');
  if (idx <= 0) return false;
  const payload = token.slice(0, idx);
  const sig = token.slice(idx + 1);
  const expected = await hmac(payload, secret);
  if (sig.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}
```

- [ ] **Step 4: Run the session test — expect PASS.**

- [ ] **Step 5: Create the scaffold files**

`apps/web/package.json`:
```json
{
  "name": "@scanner/web",
  "version": "0.0.0",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "next dev -p 3000",
    "build": "next build",
    "start": "next start -p 3000",
    "typecheck": "tsc --noEmit -p tsconfig.json"
  },
  "dependencies": {
    "@scanner/core": "*",
    "next": "15.1.0",
    "react": "19.0.0",
    "react-dom": "19.0.0",
    "@tanstack/react-table": "^8.20.5",
    "@tanstack/react-virtual": "^3.10.8"
  },
  "devDependencies": {
    "@types/react": "^19.0.0",
    "@types/react-dom": "^19.0.0",
    "autoprefixer": "^10.4.20",
    "postcss": "^8.4.47",
    "tailwindcss": "^3.4.14"
  }
}
```

`apps/web/next.config.mjs`:
```js
/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@scanner/core'],
};
export default nextConfig;
```

`apps/web/tsconfig.json`:
```json
{
  "compilerOptions": {
    "target": "ES2022",
    "lib": ["dom", "dom.iterable", "ES2023"],
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "jsx": "preserve",
    "strict": true,
    "noEmit": true,
    "esModuleInterop": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "skipLibCheck": true,
    "plugins": [{ "name": "next" }],
    "paths": { "@/*": ["./src/*"] }
  },
  "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
  "exclude": ["node_modules"]
}
```

`apps/web/next-env.d.ts`:
```ts
/// <reference types="next" />
/// <reference types="next/image-types/global" />
```

`apps/web/postcss.config.mjs`:
```js
export default { plugins: { tailwindcss: {}, autoprefixer: {} } };
```

`apps/web/tailwind.config.ts`:
```ts
import type { Config } from 'tailwindcss';
export default {
  content: ['./app/**/*.{ts,tsx}', './src/**/*.{ts,tsx}'],
  theme: { extend: {} },
  plugins: [],
} satisfies Config;
```

`apps/web/app/globals.css`:
```css
@tailwind base;
@tailwind components;
@tailwind utilities;
:root { color-scheme: dark; }
body { @apply bg-neutral-950 text-neutral-200; }
```

`apps/web/src/lib/webenv.ts`:
```ts
export function appPassword(): string {
  const v = process.env.APP_PASSWORD;
  if (!v) throw new Error('Missing APP_PASSWORD');
  return v;
}
export function sessionSecret(): string {
  const v = process.env.SESSION_SECRET;
  if (!v) throw new Error('Missing SESSION_SECRET');
  return v;
}
```

`apps/web/app/layout.tsx`:
```tsx
import './globals.css';
import type { ReactNode } from 'react';

export const metadata = { title: 'Scanner', description: 'Meme coin research scanner' };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen">
        {children}
        <footer className="fixed bottom-0 inset-x-0 bg-neutral-900/90 text-[11px] text-neutral-500 text-center py-1 border-t border-neutral-800">
          Research signals, not financial advice. Not investment advice.
        </footer>
      </body>
    </html>
  );
}
```

- [ ] **Step 6: Create the auth middleware `apps/web/middleware.ts`**

```ts
import { NextResponse, type NextRequest } from 'next/server';
import { verifySession, SESSION_COOKIE } from './src/lib/session';

export async function middleware(req: NextRequest) {
  // Fail CLOSED when the secret is missing: never HMAC with '' — the payload
  // is a public constant, so an empty-key signature is precomputable.
  const secret = process.env.SESSION_SECRET;
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const ok = secret ? await verifySession(token, secret) : false;
  const { pathname } = req.nextUrl;
  const isPublic = pathname === '/login' || pathname === '/api/auth/login';
  if (ok || isPublic) return NextResponse.next();
  if (pathname.startsWith('/api/')) return new NextResponse('Unauthorized', { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = '/login';
  return NextResponse.redirect(url);
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
```

- [ ] **Step 7: Create login page + auth API routes**

`apps/web/app/login/page.tsx`:
```tsx
'use client';
import { useState } from 'react';

export default function LoginPage() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    if (res.ok) window.location.href = '/';
    else setError('Incorrect password');
  }
  return (
    <main className="flex min-h-screen items-center justify-center">
      <form onSubmit={submit} className="w-72 space-y-3 rounded border border-neutral-800 p-6">
        <h1 className="text-sm font-semibold text-neutral-300">Scanner</h1>
        <input
          type="password" value={password} onChange={(e) => setPassword(e.target.value)}
          placeholder="Password" autoFocus
          className="w-full rounded bg-neutral-900 border border-neutral-700 px-2 py-1 text-sm"
        />
        {error && <p className="text-xs text-red-400">{error}</p>}
        <button className="w-full rounded bg-neutral-200 text-neutral-900 text-sm py-1">Sign in</button>
      </form>
    </main>
  );
}
```

`apps/web/app/api/auth/login/route.ts`:
```ts
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { signSession, SESSION_COOKIE, SESSION_PAYLOAD } from '@/lib/session';
import { appPassword, sessionSecret } from '@/lib/webenv';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  const { password } = (await req.json()) as { password?: string };
  if (!password || password !== appPassword()) {
    return new NextResponse('Unauthorized', { status: 401 });
  }
  const token = await signSession(SESSION_PAYLOAD, sessionSecret());
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', path: '/', secure: true });
  return NextResponse.json({ ok: true });
}
```

`apps/web/app/api/auth/logout/route.ts`:
```ts
import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { SESSION_COOKIE } from '@/lib/session';

export const runtime = 'nodejs';

export async function POST() {
  const jar = await cookies();
  jar.delete(SESSION_COOKIE);
  return NextResponse.json({ ok: true });
}
```

- [ ] **Step 8: Add scripts to root `package.json`**

```json
    "dev:web": "npm -w @scanner/web run dev",
    "typecheck:web": "npm -w @scanner/web run typecheck"
```

- [ ] **Step 9: Install, unit test, web typecheck, best-effort build**

Run:
```bash
npm install
npm test                 # session test + all prior units green
npm run typecheck:web    # apps/web tsc --noEmit clean
```
Then best-effort (may require env; if it fails only due to missing DB/env, note it and continue):
```bash
npm -w @scanner/web run build || echo "next build deferred (needs env/DB) — noted"
```

- [ ] **Step 10: Commit**

```bash
git add -A
git commit -m "feat(m1): scaffold apps/web with edge-safe session auth + login"
```

> **USER-RUN (deferred):** set `APP_PASSWORD` + `SESSION_SECRET` in `.env`; `npm run dev:web` and log in.

---

### Task 8: Data API routes + narrative write-back

**Files:**
- Create: `apps/web/app/api/tokens/route.ts`, `apps/web/app/api/tokens/[ca]/route.ts`, `apps/web/app/api/tokens/[ca]/narrative/route.ts`
- Create: `packages/core/src/repo/narrative.ts` (+ export from `index.ts`)
- Test: `packages/core/src/repo/narrative.integration.test.ts`

**Interfaces:**
- Produces: `updateNarrative(ca, { note?, score?, watchlist? })` in core; three JSON API routes returning `DashboardRow`(s).

- [ ] **Step 1: Create `packages/core/src/repo/narrative.ts`**

```ts
import { eq } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { tokens } from '../db/schema.js';

export interface NarrativeUpdate {
  note?: string | null;
  score?: number | null;
  watchlist?: boolean;
}

export async function updateNarrative(ca: string, u: NarrativeUpdate): Promise<void> {
  const set: Record<string, unknown> = {};
  if ('note' in u) set.narrativeNote = u.note ?? null;
  if ('score' in u) set.narrativeScore = u.score ?? null;
  if ('watchlist' in u) set.watchlist = u.watchlist;
  if (Object.keys(set).length === 0) return;
  await getDb().update(tokens).set(set).where(eq(tokens.ca, ca));
}
```
Export from `index.ts`: `export { updateNarrative, type NarrativeUpdate } from './repo/narrative.js';`

- [ ] **Step 2: Create `apps/web/app/api/tokens/route.ts`** (ranked list with filters)

```ts
import { NextResponse } from 'next/server';
import { dashboardRows } from '@scanner/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const rows = await dashboardRows();
  const url = new URL(req.url);
  const q = url.searchParams;
  const minLiq = q.get('minLiq') ? Number(q.get('minLiq')) : null;
  const minScore = q.get('minScore') ? Number(q.get('minScore')) : null;
  const maxAgeHours = q.get('maxAgeHours') ? Number(q.get('maxAgeHours')) : null;
  const safetyPassed = q.get('safetyPassed'); // 'true' | 'false' | null
  const now = Date.now();

  const filtered = rows.filter((r) => {
    if (minLiq != null && (r.liquidityUsd ?? 0) < minLiq) return false;
    if (minScore != null && (r.conviction ?? -1) < minScore) return false;
    if (safetyPassed === 'true' && r.safetyPassed !== true) return false;
    if (safetyPassed === 'false' && r.safetyPassed === true) return false;
    if (maxAgeHours != null) {
      const base = r.pairCreatedAt ?? r.firstSeenAt;
      const ageH = (now - base.getTime()) / 3_600_000;
      if (ageH > maxAgeHours) return false;
    }
    return true;
  });

  return NextResponse.json({ rows: filtered, serverTime: new Date().toISOString() });
}
```

- [ ] **Step 3: Create `apps/web/app/api/tokens/[ca]/route.ts`**

```ts
import { NextResponse } from 'next/server';
import { tokenDetail } from '@scanner/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ ca: string }> }) {
  const { ca } = await params;
  const row = await tokenDetail(ca);
  if (!row) return new NextResponse('Not found', { status: 404 });
  return NextResponse.json({ row, serverTime: new Date().toISOString() });
}
```

- [ ] **Step 4: Create `apps/web/app/api/tokens/[ca]/narrative/route.ts`**

```ts
import { NextResponse } from 'next/server';
import { updateNarrative } from '@scanner/core';

export const runtime = 'nodejs';

export async function POST(req: Request, { params }: { params: Promise<{ ca: string }> }) {
  const { ca } = await params;
  let body: { note?: string | null; score?: number | null; watchlist?: boolean };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return new NextResponse('Invalid JSON', { status: 400 });
  }
  // The narrative score is the stage-2 manual override feeding the scoring
  // engine — validate hard: number in [0,100] or null, nothing else.
  if ('score' in body && body.score !== null) {
    if (typeof body.score !== 'number' || !Number.isFinite(body.score) || body.score < 0 || body.score > 100) {
      return new NextResponse('score must be a number in [0,100] or null', { status: 400 });
    }
  }
  if ('note' in body && body.note !== null && typeof body.note !== 'string') {
    return new NextResponse('note must be a string or null', { status: 400 });
  }
  if ('watchlist' in body && typeof body.watchlist !== 'boolean') {
    return new NextResponse('watchlist must be a boolean', { status: 400 });
  }
  await updateNarrative(ca, body);
  return NextResponse.json({ ok: true });
}
```

- [ ] **Step 5: Write the integration test `packages/core/src/repo/narrative.integration.test.ts`** (DO NOT run — needs Postgres)

```ts
import { describe, it, expect, afterAll } from 'vitest';
import { getDb, closeDb } from '../db/client.js';
import { tokens } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { updateNarrative } from './narrative.js';

const ca = 'NARR_CA_1';
describe('updateNarrative (requires Postgres + migrations)', () => {
  afterAll(async () => {
    await getDb().delete(tokens).where(eq(tokens.ca, ca));
    await closeDb();
  });
  it('updates only provided fields', async () => {
    const db = getDb();
    await db.delete(tokens).where(eq(tokens.ca, ca));
    await db.insert(tokens).values({ ca, name: 'N', symbol: 'N' });
    await updateNarrative(ca, { note: 'strong meta', score: 70, watchlist: true });
    const rows = await db.select().from(tokens).where(eq(tokens.ca, ca));
    expect(rows[0]?.narrativeNote).toBe('strong meta');
    expect(rows[0]?.narrativeScore).toBe(70);
    expect(rows[0]?.watchlist).toBe(true);
  });
});
```

- [ ] **Step 6: Typecheck (`npm run typecheck` + `npm run typecheck:web`) + `npm test` + commit**

```bash
git add -A
git commit -m "feat(m1): add tokens list/detail/narrative API routes + core write"
```

> **USER-RUN (deferred):** `npm run test:integration` for `narrative.integration.test.ts`; exercise the routes via the running app.

---

### Task 9: Scanner dashboard page

**Files:**
- Create: `apps/web/app/page.tsx`, `apps/web/src/components/DashboardTable.tsx`, `apps/web/src/lib/format.ts`

**Interfaces:**
- Consumes: `GET /api/tokens`. Produces the ranked, virtualized, filterable, auto-refreshing table.

- [ ] **Step 1: Create `apps/web/src/lib/format.ts`**

```ts
export function usd(n: number | null): string {
  if (n == null) return '—';
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}
export function ageLabel(base: string | null, firstSeen: string): string {
  const b = new Date(base ?? firstSeen).getTime();
  const h = (Date.now() - b) / 3_600_000;
  if (h < 1) return `${Math.round(h * 60)}m`;
  if (h < 48) return `${h.toFixed(1)}h`;
  return `${(h / 24).toFixed(1)}d`;
}
export function freshness(ts: string | null): { label: string; stale: boolean } {
  if (!ts) return { label: 'no data', stale: true };
  const s = (Date.now() - new Date(ts).getTime()) / 1000;
  const label = s < 90 ? `${Math.round(s)}s ago` : `${Math.round(s / 60)}m ago`;
  return { label, stale: s > 600 }; // >2× the ~5min enrichment interval
}
```

- [ ] **Step 2: Create `apps/web/app/page.tsx`** (server shell → client table)

```tsx
import DashboardTable from '@/components/DashboardTable';

export const dynamic = 'force-dynamic';

export default function Home() {
  return (
    <main className="p-4 pb-8">
      <div className="mb-3 flex items-center justify-between">
        <h1 className="text-sm font-semibold text-neutral-300">Scanner — ranked candidates</h1>
        <form action="/api/auth/logout" method="post">
          <button className="text-xs text-neutral-500 hover:text-neutral-300">Sign out</button>
        </form>
      </div>
      <DashboardTable />
    </main>
  );
}
```

- [ ] **Step 3: Create `apps/web/src/components/DashboardTable.tsx`** (client: polling + filters + virtualized table)

```tsx
'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { usd, ageLabel, freshness } from '@/lib/format';

interface Row {
  ca: string; name: string; symbol: string; pairCreatedAt: string | null; firstSeenAt: string;
  mcap: number | null; liquidityUsd: number | null; volume24h: number | null; snapshotTs: string | null;
  conviction: number | null; subScores: Record<string, number> | null;
  completeness: { active: number; total: number } | null; scoreTs: string | null;
  safetyPassed: boolean | null; failReasons: string[]; safetyTs: string | null;
}

export default function DashboardTable() {
  const [rows, setRows] = useState<Row[]>([]);
  const [safetyOnly, setSafetyOnly] = useState(true);
  const [minScore, setMinScore] = useState(0);
  const [showFailed, setShowFailed] = useState(false);
  const parentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    async function load() {
      const qs = new URLSearchParams();
      if (safetyOnly && !showFailed) qs.set('safetyPassed', 'true');
      if (showFailed) qs.set('safetyPassed', 'false');
      if (minScore > 0) qs.set('minScore', String(minScore));
      const res = await fetch(`/api/tokens?${qs.toString()}`, { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (alive) setRows(data.rows);
    }
    load();
    const id = setInterval(load, 20_000);
    return () => { alive = false; clearInterval(id); };
  }, [safetyOnly, minScore, showFailed]);

  const virt = useVirtualizer({
    count: rows.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 34,
    overscan: 12,
  });

  const cols = useMemo(
    () => ['#', 'Token', 'Conviction', 'Complete', 'MCap', 'Liq', 'Vol/MC', 'Age', 'Safety', 'As of'],
    [],
  );

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-4 text-xs text-neutral-400">
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={showFailed} onChange={(e) => setShowFailed(e.target.checked)} />
          Failed-safety list
        </label>
        <label className="flex items-center gap-1">
          Min score
          <input type="number" value={minScore} min={0} max={100}
            onChange={(e) => setMinScore(Number(e.target.value))}
            className="w-16 bg-neutral-900 border border-neutral-700 rounded px-1" />
        </label>
        <span className="text-neutral-600">{rows.length} tokens · refreshes 20s</span>
      </div>

      <div className="grid grid-cols-[40px_2fr_90px_80px_90px_80px_70px_60px_110px_90px] gap-x-2 px-2 text-[11px] uppercase text-neutral-500 border-b border-neutral-800 pb-1">
        {cols.map((c) => <div key={c}>{c}</div>)}
      </div>

      <div ref={parentRef} className="h-[70vh] overflow-auto">
        <div style={{ height: virt.getTotalSize(), position: 'relative' }}>
          {virt.getVirtualItems().map((vi) => {
            const r = rows[vi.index]!;
            const volMc = r.mcap && r.volume24h ? (r.volume24h / r.mcap).toFixed(2) : '—';
            const fr = freshness(r.scoreTs ?? r.snapshotTs);
            return (
              <a key={r.ca} href={`/token/${r.ca}`}
                className="grid grid-cols-[40px_2fr_90px_80px_90px_80px_70px_60px_110px_90px] gap-x-2 px-2 items-center text-xs border-b border-neutral-900 hover:bg-neutral-900"
                style={{ position: 'absolute', top: vi.start, height: 34, width: '100%' }}>
                <div className="text-neutral-600">{vi.index + 1}</div>
                <div className="truncate"><span className="text-neutral-200">{r.symbol}</span> <span className="text-neutral-600">{r.name}</span></div>
                <div className={r.conviction && r.conviction >= 60 ? 'text-emerald-400' : 'text-neutral-300'}>
                  {r.conviction != null ? r.conviction.toFixed(0) : '—'}
                </div>
                <div className="text-neutral-500">{r.completeness ? `${r.completeness.active}/${r.completeness.total}` : '—'}</div>
                <div>{usd(r.mcap)}</div>
                <div>{usd(r.liquidityUsd)}</div>
                <div>{volMc}</div>
                <div>{ageLabel(r.pairCreatedAt, r.firstSeenAt)}</div>
                <div className={r.safetyPassed === false ? 'text-amber-400' : 'text-emerald-400'}>
                  {r.safetyPassed === true ? 'pass' : r.failReasons.length ? 'FAIL' : 'partial'}
                </div>
                <div className={fr.stale ? 'text-red-400' : 'text-neutral-500'}>{fr.label}</div>
              </a>
            );
          })}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 4: Web typecheck + best-effort build + commit**

Run: `npm run typecheck:web` (clean). `npm -w @scanner/web run build || echo "build deferred (env/DB) — noted"`.
```bash
git add -A
git commit -m "feat(m1): add auto-refreshing virtualized scanner dashboard"
```

---

### Task 10: Token detail page

**Files:**
- Create: `apps/web/app/token/[ca]/page.tsx`, `apps/web/src/components/NarrativeForm.tsx`, `apps/web/src/components/GateChecklist.tsx`

**Interfaces:**
- Consumes: `tokenDetail` (server-side, from `@scanner/core`) + `POST /api/tokens/[ca]/narrative`.

- [ ] **Step 1: Create `apps/web/src/components/GateChecklist.tsx`**

```tsx
const GATE_LABELS: Record<string, string> = {
  lp: 'LP locked/burned', mint: 'Mint authority revoked', freeze: 'Freeze authority revoked',
  honeypot: 'No honeypot', supplyConcentration: 'Top-10 concentration',
};
const COLOR: Record<string, string> = { pass: 'text-emerald-400', fail: 'text-red-400', unknown: 'text-neutral-500' };

export default function GateChecklist({ gates, top10 }: { gates: Record<string, string> | null; top10: number | null }) {
  if (!gates) return <p className="text-xs text-neutral-500">No safety check yet.</p>;
  return (
    <ul className="text-xs space-y-1">
      {Object.entries(gates).map(([k, v]) => (
        <li key={k} className="flex justify-between">
          <span>{GATE_LABELS[k] ?? k}{k === 'supplyConcentration' && top10 != null ? ` (${top10.toFixed(1)}%, ≤25%)` : ''}</span>
          <span className={COLOR[v] ?? ''}>{v}</span>
        </li>
      ))}
    </ul>
  );
}
```

- [ ] **Step 2: Create `apps/web/src/components/NarrativeForm.tsx`** (client)

```tsx
'use client';
import { useState } from 'react';

export default function NarrativeForm(props: {
  ca: string; initialNote: string | null; initialScore: number | null; initialWatchlist: boolean;
}) {
  const [note, setNote] = useState(props.initialNote ?? '');
  const [score, setScore] = useState<string>(props.initialScore != null ? String(props.initialScore) : '');
  const [watchlist, setWatchlist] = useState(props.initialWatchlist);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  async function save() {
    setError('');
    const res = await fetch(`/api/tokens/${props.ca}/narrative`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ note: note || null, score: score === '' ? null : Number(score), watchlist }),
    });
    if (!res.ok) {
      setError(await res.text());
      return; // never claim "saved" on a rejected write
    }
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  return (
    <div className="space-y-2 text-xs">
      <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Narrative note (stage 2 — human judgment)"
        className="w-full h-20 bg-neutral-900 border border-neutral-700 rounded p-2" />
      <div className="flex items-center gap-3">
        <label className="flex items-center gap-1">Narrative score
          <input type="number" min={0} max={100} value={score} onChange={(e) => setScore(e.target.value)}
            className="w-16 bg-neutral-900 border border-neutral-700 rounded px-1" />
        </label>
        <label className="flex items-center gap-1">
          <input type="checkbox" checked={watchlist} onChange={(e) => setWatchlist(e.target.checked)} /> Watchlist
        </label>
        <button onClick={save} className="rounded bg-neutral-200 text-neutral-900 px-2 py-0.5">Save</button>
        {saved && <span className="text-emerald-400">saved</span>}
        {error && <span className="text-red-400">{error}</span>}
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Create `apps/web/app/token/[ca]/page.tsx`** (server component reads core directly)

```tsx
import { tokenDetail } from '@scanner/core';
import { notFound } from 'next/navigation';
import GateChecklist from '@/components/GateChecklist';
import NarrativeForm from '@/components/NarrativeForm';
import { usd } from '@/lib/format';

export const dynamic = 'force-dynamic';

export default async function TokenPage({ params }: { params: Promise<{ ca: string }> }) {
  const { ca } = await params;
  const row = await tokenDetail(ca);
  if (!row) notFound();
  const subs = (row.subScores ?? {}) as Record<string, number>;
  const completeness = row.completeness as { active: number; total: number; pending?: string[] } | null;

  return (
    <main className="p-4 pb-10 max-w-3xl space-y-5">
      <a href="/" className="text-xs text-neutral-500 hover:text-neutral-300">← back</a>
      <header>
        <h1 className="text-lg text-neutral-100">{row.symbol} <span className="text-neutral-500 text-sm">{row.name}</span></h1>
        <p className="text-xs text-neutral-500 break-all">{row.ca}</p>
        <div className="mt-1 flex gap-3 text-xs text-sky-400">
          <a href={`https://dexscreener.com/solana/${row.ca}`} target="_blank" rel="noreferrer">DEX Screener</a>
          <a href={`https://gmgn.ai/sol/token/${row.ca}`} target="_blank" rel="noreferrer">GMGN</a>
          <a href={`https://solscan.io/token/${row.ca}`} target="_blank" rel="noreferrer">Solscan</a>
        </div>
      </header>

      <section className="grid grid-cols-2 gap-4">
        <div className="rounded border border-neutral-800 p-3">
          <h2 className="text-xs uppercase text-neutral-500 mb-2">Conviction</h2>
          <p className="text-3xl text-neutral-100">{row.conviction != null ? row.conviction.toFixed(0) : '—'}</p>
          {completeness && <p className="text-xs text-neutral-500 mt-1">{completeness.active}/{completeness.total} sub-scores active{completeness.pending?.length ? ` · pending: ${completeness.pending.join(', ')}` : ''}</p>}
          <ul className="mt-2 text-xs space-y-0.5">
            {Object.entries(subs).map(([k, v]) => <li key={k} className="flex justify-between"><span className="text-neutral-400">{k}</span><span>{Number(v).toFixed(0)}</span></li>)}
          </ul>
        </div>
        <div className="rounded border border-neutral-800 p-3">
          <h2 className="text-xs uppercase text-neutral-500 mb-2">Market</h2>
          <ul className="text-xs space-y-0.5">
            <li className="flex justify-between"><span className="text-neutral-400">Price</span><span>{row.priceUsd != null ? `$${row.priceUsd}` : '—'}</span></li>
            <li className="flex justify-between"><span className="text-neutral-400">MCap</span><span>{usd(row.mcap)}</span></li>
            <li className="flex justify-between"><span className="text-neutral-400">Liquidity</span><span>{usd(row.liquidityUsd)}</span></li>
            <li className="flex justify-between"><span className="text-neutral-400">24h Vol</span><span>{usd(row.volume24h)}</span></li>
          </ul>
        </div>
      </section>

      <section className="rounded border border-neutral-800 p-3">
        <h2 className="text-xs uppercase text-neutral-500 mb-2">Safety gates (stage 4)</h2>
        <GateChecklist gates={row.gates as Record<string, string> | null} top10={row.top10HolderPct} />
        {row.failReasons.length > 0 && <p className="mt-2 text-xs text-red-400">Failed: {row.failReasons.join('; ')}</p>}
      </section>

      <section className="rounded border border-neutral-800 p-3">
        <h2 className="text-xs uppercase text-neutral-500 mb-2">Narrative (stage 2 — manual)</h2>
        <NarrativeForm ca={row.ca} initialNote={row.narrativeNote} initialScore={row.narrativeScore} initialWatchlist={row.watchlist} />
      </section>

      <section className="rounded border border-neutral-800 p-3 text-xs text-neutral-600">
        <h2 className="text-xs uppercase text-neutral-500 mb-1">Smart money & history</h2>
        Charts (holder/score/divergence) arrive in M3; smart-money holders in M2.
      </section>
    </main>
  );
}
```

- [ ] **Step 4: Web typecheck + best-effort build + full unit suite + commit**

Run: `npm run typecheck` (core/workers) + `npm run typecheck:web` (clean) + `npm test` (green). `npm -w @scanner/web run build || echo "build deferred — noted"`.
```bash
git add -A
git commit -m "feat(m1): add token detail page with checklist, breakdown, narrative"
```

> **USER-RUN (deferred):** full live verification — `docker compose up -d && npm run db:migrate && npm run db:seed`, run the orchestrator to populate scores, then `npm run dev:web`, log in, and confirm the ranked list refreshes and detail pages render.

---

## Self-Review

**1. Spec coverage (against `2026-07-30-m1-score-dashboard-design.md`):**
- config_versions + score_history + tokens narrative columns (§2) — Task 1. ✓
- Versioned config, zero magic numbers, tier/age helpers (§1) — Task 2. ✓
- Pure renormalized engine with completeness, concentration-as-gate-only, narrative-only-when-rated, unknown≠0, hard-fail→0 (§1) — Task 3. ✓
- Active-config loader + v1 seed (§2) — Task 4. ✓
- Score persistence + ranked/detail queries (§4) — Task 5. ✓
- Scorer job + orchestrator wiring (§3) — Task 6. ✓
- apps/web scaffold + password auth (APP_PASSWORD + SESSION_SECRET) + middleware + login (§4 auth) — Task 7. ✓
- API routes: tokens list (filters), token detail, narrative write (§4) — Task 8. ✓
- Scanner dashboard: virtualized table, filters, freshness, completeness, failed-safety view, 20s poll (§4) — Task 9. ✓
- Token detail: 7-stage checklist w/ value-vs-threshold, score breakdown + completeness, narrative + watchlist, M2/M3 placeholders, out-links (§4) — Task 10. ✓
- Frontend reads only own API/DB layer; disclaimer chrome (§4, constraints) — layout + routes. ✓
- Testing: pure engine TDD, config/queries/narrative integration tests, session unit test (§5) — Tasks 2,3,4,5,7,8. ✓

**2. Placeholder scan:** No TBD/TODO. Every code step has complete code; every test step has real assertions. The M2/M3 "coming soon" sections on the detail page are intentional product placeholders, not plan placeholders. ✓

**3. Type consistency:** `ScoringConfig`/`SubScoreKey`/`Tier`/`AgeBand` (Task 2) are consumed unchanged in Tasks 3/4. `ScoreResult` (Task 3) is consumed by `insertScore` (Task 5) and produced by the scorer (Task 6). `DashboardRow` (Task 5) is the shape the API routes (Task 8) return and the dashboard/detail (Tasks 9/10) consume. `SESSION_COOKIE`/`SESSION_PAYLOAD`/`signSession`/`verifySession` (Task 7) are used consistently in middleware + login route. `GateResult`/`GateStatus` reused from M0 unchanged. ✓

**Deviations / notes, called out honestly:**
- **Sub-score formulas are deliberately simple v1 heuristics** (tiered vol/mcap, liquidity, age, liq/mcap). Per the spec, "tuning weights IS the product" — these are config-driven starting points, expected to be tuned against stored history, not final.
- **`apps/web` is NOT added to the root `tsc -b` project references** (Next apps aren't composite TS projects). It has its own `typecheck:web` script. `npm run typecheck` covers core/workers; `npm run typecheck:web` covers the web app. Both must pass.
- **The live web app + all integration tests are deferred to the user** (no Docker/Next-server/Helius in the build env). In-agent guards are: the pure-logic unit tests (config, scoring engine, session) + both typechecks + a best-effort `next build`. Each Part-B task report states this explicitly.
- **Session uses Web Crypto (not `node:crypto`)** so the same `verifySession` works in Next's edge middleware and node route handlers — a deliberate choice to avoid the common "node:crypto in edge middleware" runtime failure.

## Post-M1 whole-branch review fixes

The final whole-branch review found one Critical seam bug and five Important deferred-run blockers. All fixed before merge:

1. **(Critical) Default dashboard list was structurally empty.** `safety_checks.passed` can never be `true` in M0/M1 (lp/honeypot are always `unknown`), so the default `safetyPassed=true` filter matched nothing. Fix: `score_history` gains a persisted `hard_fail` column (migration 0002); the list API replaces `safetyPassed` with a `safety` tri-state param — default `notfailed` (excludes only genuinely hard-failed rows), plus `all` / `passed` / `failed`; the dashboard's dead `safetyOnly` state is removed in favor of a safety `<select>`.
2. **(Important) Integration tests raced over the shared `v1` config row.** `vitest.integration.config.ts` sets `fileParallelism: false`; the config integration test deactivates rows instead of deleting `v1` (FK-safe against live data) and restores via `seedConfig()` in afterAll.
3. **(Important) `apps/web` never saw the root `.env`.** `next.config.mjs` loads the repo-root env via `@next/env`'s `loadEnvConfig`; `.env.example` documents `APP_PASSWORD` + `SESSION_SECRET`.
4. **(Important) Un-seeded config caused silent per-token FK failures.** The orchestrator calls the idempotent `seedConfig()` at startup; a root README documents the `db:up → db:migrate → db:seed → orchestrator → dev:web` sequence.
5. **(Important) Logout dumped `{"ok":true}` JSON.** The logout route now 303-redirects to `/login`.
6. **(Important) `secure: true` cookie broke Safari on http://localhost.** Now `secure: process.env.NODE_ENV === 'production'`.
7. **(Minor, taken now while the table is empty)** `insertScore` persists `hardFail`; `safetyPassed === null` renders neutral gray ("unchecked") instead of emerald "partial"; the stale-threshold comment in `format.ts` corrected.

