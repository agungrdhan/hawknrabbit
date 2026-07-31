# M0 — Pipeline Spike Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up a local-first Solana token pipeline that continuously discovers pairs from DEX Screener, snapshots their metrics into Postgres, runs hard safety gates using Helius, and exposes a queryable "failed safety" / candidate list.

**Architecture:** A monorepo (npm workspaces) with a shared `@scanner/core` package (Drizzle schema, adapters, pure gate engine, rate limiter, queries) consumed by `@scanner/workers` (discovery poller, enrichment+safety job, orchestrator). External I/O lives only in adapters; adapters return a typed `Result` and never throw into the pipeline. A single orchestrator process schedules jobs on intervals via a Postgres-backed `job_state` table, so the same code runs as one dev process now or split under PM2 later.

**Tech Stack:** Node 22, TypeScript 5, npm workspaces, Drizzle ORM + drizzle-kit, postgres.js driver, Postgres 16 (Docker Compose), Vitest, tsx (dev runner), native `fetch`.

## Global Constraints

- Node.js: `>=22` (native `fetch`, no polyfill). Copied from environment.
- Solana only. Every discovered token's `chainId` must equal `solana`; others are dropped at the adapter boundary.
- Free tiers only: DEX Screener is keyless; Helius uses a free-tier API key from `HELIUS_API_KEY`. No paid sources.
- Adapters MUST return `Result<T>` (`ok | stale | error`) and MUST NOT throw into the pipeline.
- Zero magic numbers in gate logic: all thresholds come from a `GateConfig` object, never inline literals.
- Freshness honesty: every stored metric row carries the `fetchedAt`/`ts` timestamp of the data it represents.
- All external responses are persisted to `raw_responses` for debugging/re-scoring.
- Secrets come from environment variables only; never commit `.env` (only `.env.example`).
- Package scope: workspace packages are named `@scanner/core` and `@scanner/workers`.

---

## File Structure

**Created in this milestone:**

- `package.json` (root) — workspaces config, shared scripts
- `tsconfig.base.json` — shared TS compiler options
- `vitest.config.ts` (root) — test runner config
- `docker-compose.yml` — Postgres 16 service
- `.env.example` — documented env vars
- `packages/core/package.json`, `packages/core/tsconfig.json`
- `packages/core/src/index.ts` — package barrel
- `packages/core/src/env.ts` — validated env accessor
- `packages/core/src/db/client.ts` — Drizzle client + connection
- `packages/core/src/db/schema.ts` — M0 tables
- `packages/core/src/db/migrate.ts` — migration runner
- `packages/core/drizzle.config.ts` — drizzle-kit config
- `packages/core/src/types/domain.ts` — normalized domain types + `Result`
- `packages/core/src/adapters/source.ts` — `Source` interface
- `packages/core/src/adapters/dexscreener.ts` — discovery adapter
- `packages/core/src/adapters/helius.ts` — security adapter
- `packages/core/src/ratelimit/bucket.ts` — Postgres-backed token bucket
- `packages/core/src/scoring/gates.ts` — pure hard-gate engine
- `packages/core/src/queries/tokens.ts` — candidate / failed-safety queries
- `packages/core/src/repo/snapshots.ts` — upsert token + insert snapshot + safety
- `apps/workers/package.json`, `apps/workers/tsconfig.json`
- `apps/workers/src/jobs/discovery.ts` — discovery job
- `apps/workers/src/jobs/enrichment.ts` — enrichment + safety job
- `apps/workers/src/orchestrator.ts` — interval scheduler entrypoint
- `apps/workers/src/cli/list.ts` — inspect candidate/failed lists
- Test files colocated under each package's `test/` or `*.test.ts` (paths given per task)
- Fixtures under `packages/core/test/fixtures/`

**Not in M0** (later milestones): `apps/web` (M1), `score_history` + scoring weights (M1), `wallets`/`wallet_events` (M2), charts (M3), `trades` (M4). Do not create these now.

---

### Task 1: Monorepo scaffolding + test/typecheck harness

**Files:**
- Create: `package.json`, `tsconfig.base.json`, `tsconfig.json` (root solution file), `vitest.config.ts`, `.gitignore` (already exists — verify), `packages/core/package.json`, `packages/core/tsconfig.json`, `packages/core/src/index.ts`, `apps/workers/package.json`, `apps/workers/tsconfig.json`
- Test: `packages/core/src/smoke.test.ts`

**Interfaces:**
- Produces: workspace layout with `@scanner/core` and `@scanner/workers`; `npm test` and `npm run typecheck` runnable from root.

- [ ] **Step 1: Write the failing smoke test**

Create `packages/core/src/smoke.test.ts`:

```ts
import { describe, it, expect } from 'vitest';

describe('toolchain smoke', () => {
  it('runs vitest', () => {
    expect(1 + 1).toBe(2);
  });
});
```

- [ ] **Step 2: Create root `package.json`**

```json
{
  "name": "hawknrabbit",
  "private": true,
  "version": "0.0.0",
  "workspaces": ["packages/*", "apps/*"],
  "engines": { "node": ">=22" },
  "scripts": {
    "test": "vitest run",
    "test:watch": "vitest",
    "test:integration": "vitest run --config vitest.integration.config.ts",
    "typecheck": "tsc -b",
    "db:up": "docker compose up -d",
    "db:down": "docker compose down",
    "db:generate": "npm -w @scanner/core run db:generate",
    "db:migrate": "npm -w @scanner/core run db:migrate",
    "discovery": "npm -w @scanner/workers run discovery",
    "enrichment": "npm -w @scanner/workers run enrichment",
    "orchestrator": "npm -w @scanner/workers run orchestrator",
    "list": "npm -w @scanner/workers run list"
  },
  "devDependencies": {
    "typescript": "^5.6.0",
    "vitest": "^2.1.0",
    "tsx": "^4.19.0",
    "@types/node": "^22.7.0"
  }
}
```

- [ ] **Step 3: Create `tsconfig.base.json`**

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "lib": ["ES2023"],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "declaration": true,
    "composite": true,
    "resolveJsonModule": true,
    "types": ["node"]
  }
}
```

- [ ] **Step 3b: Create root `tsconfig.json` (solution file for `tsc -b`)**

```json
{
  "files": [],
  "references": [
    { "path": "./packages/core" },
    { "path": "./apps/workers" }
  ]
}
```

- [ ] **Step 4: Create `vitest.config.ts`**

```ts
import { defineConfig } from 'vitest/config';

// Default run = UNIT tests only. Integration tests (*.integration.test.ts)
// require a live Postgres and are excluded here; run them via
// `npm run test:integration` (see vitest.integration.config.ts).
export default defineConfig({
  test: {
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/*.integration.test.ts'],
    environment: 'node',
  },
});
```

Also create `vitest.integration.config.ts`:

```ts
import { defineConfig } from 'vitest/config';

// Integration tests only — require a live Postgres (docker compose up) and
// DATABASE_URL. Run with `npm run test:integration`.
export default defineConfig({
  test: {
    include: ['packages/**/*.integration.test.ts', 'apps/**/*.integration.test.ts'],
    environment: 'node',
  },
});
```

- [ ] **Step 5: Create `packages/core/package.json`**

```json
{
  "name": "@scanner/core",
  "version": "0.0.0",
  "type": "module",
  "main": "src/index.ts",
  "exports": { ".": "./src/index.ts" },
  "scripts": {
    "db:generate": "drizzle-kit generate",
    "db:migrate": "tsx src/db/migrate.ts"
  },
  "dependencies": {
    "drizzle-orm": "^0.36.0",
    "postgres": "^3.4.4"
  },
  "devDependencies": {
    "drizzle-kit": "^0.28.0"
  }
}
```

- [ ] **Step 6: Create `packages/core/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "outDir": "dist", "rootDir": "src" },
  "include": ["src", "drizzle.config.ts"]
}
```

- [ ] **Step 7: Create `packages/core/src/index.ts`**

```ts
export const CORE_VERSION = '0.0.0';
```

- [ ] **Step 8: Create `apps/workers/package.json`**

```json
{
  "name": "@scanner/workers",
  "version": "0.0.0",
  "type": "module",
  "scripts": {
    "discovery": "tsx src/jobs/discovery.ts",
    "enrichment": "tsx src/jobs/enrichment.ts",
    "orchestrator": "tsx src/orchestrator.ts",
    "list": "tsx src/cli/list.ts"
  },
  "dependencies": {
    "@scanner/core": "*"
  }
}
```

- [ ] **Step 9: Create `apps/workers/tsconfig.json`**

```json
{
  "extends": "../../tsconfig.base.json",
  "compilerOptions": { "outDir": "dist", "rootDir": "src" },
  "references": [{ "path": "../../packages/core" }],
  "include": ["src"]
}
```

- [ ] **Step 10: Install and run the smoke test**

Run:
```bash
npm install
npm test
```
Expected: Vitest reports `smoke.test.ts` passing (1 test). `npm install` completes with the two workspaces linked.

- [ ] **Step 11: Commit**

```bash
git add -A
git commit -m "chore: scaffold monorepo workspaces + test/typecheck harness"
```

---

### Task 2: Docker Compose Postgres + env accessor

**Files:**
- Create: `docker-compose.yml`, `.env.example`, `packages/core/src/env.ts`
- Test: `packages/core/src/env.test.ts`

**Interfaces:**
- Produces: `getEnv(): Env` returning `{ databaseUrl: string; heliusApiKey: string | null }`; a running Postgres on `localhost:5433`.

- [ ] **Step 1: Write the failing test**

Create `packages/core/src/env.test.ts`:

```ts
import { describe, it, expect, beforeEach } from 'vitest';
import { readEnv } from './env.js';

describe('readEnv', () => {
  it('reads DATABASE_URL and optional HELIUS_API_KEY from a source object', () => {
    const env = readEnv({ DATABASE_URL: 'postgres://x', HELIUS_API_KEY: 'abc' });
    expect(env.databaseUrl).toBe('postgres://x');
    expect(env.heliusApiKey).toBe('abc');
  });

  it('allows a missing HELIUS_API_KEY (null)', () => {
    const env = readEnv({ DATABASE_URL: 'postgres://x' });
    expect(env.heliusApiKey).toBeNull();
  });

  it('throws when DATABASE_URL is missing', () => {
    expect(() => readEnv({})).toThrow(/DATABASE_URL/);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run packages/core/src/env.test.ts`
Expected: FAIL — cannot find module `./env.js`.

- [ ] **Step 3: Create `packages/core/src/env.ts`**

```ts
export interface Env {
  databaseUrl: string;
  heliusApiKey: string | null;
}

export function readEnv(source: Record<string, string | undefined>): Env {
  const databaseUrl = source.DATABASE_URL;
  if (!databaseUrl) throw new Error('Missing required env var: DATABASE_URL');
  return {
    databaseUrl,
    heliusApiKey: source.HELIUS_API_KEY ?? null,
  };
}

let cached: Env | null = null;
export function getEnv(): Env {
  if (!cached) cached = readEnv(process.env);
  return cached;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run packages/core/src/env.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Create `docker-compose.yml`**

```yaml
services:
  postgres:
    image: postgres:16
    container_name: scanner-pg
    restart: unless-stopped
    environment:
      POSTGRES_USER: scanner
      POSTGRES_PASSWORD: scanner
      POSTGRES_DB: scanner
    ports:
      - "5433:5432"
    volumes:
      - ./postgres-data:/var/lib/postgresql/data
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U scanner -d scanner"]
      interval: 5s
      timeout: 5s
      retries: 10
```

- [ ] **Step 6: Create `.env.example`**

```bash
# Postgres (matches docker-compose.yml; note host port 5433)
DATABASE_URL=postgres://scanner:scanner@localhost:5433/scanner

# Helius free-tier API key (https://dashboard.helius.dev). Optional for discovery-only runs.
HELIUS_API_KEY=
```

- [ ] **Step 7: Bring up Postgres and verify health**

Run:
```bash
cp .env.example .env
docker compose up -d
docker compose ps
```
Expected: `scanner-pg` shows `healthy`. (If Docker is unavailable, note it — every later DB step depends on this.)

- [ ] **Step 8: Commit**

```bash
git add -A
git commit -m "feat: add Postgres docker-compose + validated env accessor"
```

---

### Task 3: Drizzle schema (M0 tables) + client + migrations

**Files:**
- Create: `packages/core/src/db/schema.ts`, `packages/core/src/db/client.ts`, `packages/core/drizzle.config.ts`, `packages/core/src/db/migrate.ts`
- Modify: `packages/core/src/index.ts` (export db + schema)
- Test: `packages/core/src/db/schema.integration.test.ts`

**Interfaces:**
- Produces:
  - `getDb(): PostgresJsDatabase<typeof schema>` and `closeDb(): Promise<void>` from `db/client.ts`
  - tables `tokens`, `tokenSnapshots`, `safetyChecks`, `rawResponses`, `jobState` from `db/schema.ts`
  - `runMigrations(): Promise<void>` from `db/migrate.ts`

- [ ] **Step 1: Create `packages/core/src/db/schema.ts`**

```ts
import {
  pgTable, text, timestamp, doublePrecision, integer, boolean,
  jsonb, serial, index, uniqueIndex,
} from 'drizzle-orm/pg-core';

export const tokens = pgTable('tokens', {
  ca: text('ca').primaryKey(),                    // base token mint address
  name: text('name').notNull().default(''),
  symbol: text('symbol').notNull().default(''),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
  pairCreatedAt: timestamp('pair_created_at', { withTimezone: true }),
  watchlist: boolean('watchlist').notNull().default(false),
});

export const tokenSnapshots = pgTable('token_snapshots', {
  id: serial('id').primaryKey(),
  tokenCa: text('token_ca').notNull().references(() => tokens.ca),
  ts: timestamp('ts', { withTimezone: true }).notNull(),
  priceUsd: doublePrecision('price_usd'),
  mcap: doublePrecision('mcap'),
  liquidityUsd: doublePrecision('liquidity_usd'),
  volume24h: doublePrecision('volume_24h'),
  holderCount: integer('holder_count'),
  source: text('source').notNull(),
}, (t) => ({
  byTokenTs: index('snapshots_token_ts_idx').on(t.tokenCa, t.ts),
}));

export const safetyChecks = pgTable('safety_checks', {
  id: serial('id').primaryKey(),
  tokenCa: text('token_ca').notNull().references(() => tokens.ca),
  ts: timestamp('ts', { withTimezone: true }).notNull(),
  lpLockedOrBurned: text('lp_locked_or_burned').notNull(),   // 'pass'|'fail'|'unknown'
  mintRevoked: text('mint_revoked').notNull(),
  freezeRevoked: text('freeze_revoked').notNull(),
  honeypot: text('honeypot').notNull(),
  supplyConcentration: text('supply_concentration').notNull(),
  top10HolderPct: doublePrecision('top10_holder_pct'),
  passed: boolean('passed').notNull(),
  failReasons: jsonb('fail_reasons').$type<string[]>().notNull().default([]),
}, (t) => ({
  byTokenTs: index('safety_token_ts_idx').on(t.tokenCa, t.ts),
}));

export const rawResponses = pgTable('raw_responses', {
  id: serial('id').primaryKey(),
  source: text('source').notNull(),
  endpoint: text('endpoint').notNull(),
  tokenCa: text('token_ca'),
  ts: timestamp('ts', { withTimezone: true }).notNull().defaultNow(),
  body: jsonb('body').notNull(),
}, (t) => ({
  byTs: index('raw_ts_idx').on(t.ts),
}));

export const jobState = pgTable('job_state', {
  jobName: text('job_name').primaryKey(),
  lastRunAt: timestamp('last_run_at', { withTimezone: true }),
  nextRunAt: timestamp('next_run_at', { withTimezone: true }),
  cursor: text('cursor'),
  bucketTokens: doublePrecision('bucket_tokens').notNull().default(0),
  bucketRefilledAt: timestamp('bucket_refilled_at', { withTimezone: true }).notNull().defaultNow(),
});
```

- [ ] **Step 2: Create `packages/core/src/db/client.ts`**

```ts
import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { getEnv } from '../env.js';
import * as schema from './schema.js';

let sql: ReturnType<typeof postgres> | null = null;
let db: PostgresJsDatabase<typeof schema> | null = null;

export function getDb(): PostgresJsDatabase<typeof schema> {
  if (!db) {
    sql = postgres(getEnv().databaseUrl, { max: 5 });
    db = drizzle(sql, { schema });
  }
  return db;
}

export async function closeDb(): Promise<void> {
  if (sql) await sql.end();
  sql = null;
  db = null;
}

export { schema };
```

- [ ] **Step 3: Create `packages/core/drizzle.config.ts`**

```ts
import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgres://scanner:scanner@localhost:5433/scanner',
  },
});
```

- [ ] **Step 4: Create `packages/core/src/db/migrate.ts`**

```ts
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { getEnv } from '../env.js';

export async function runMigrations(): Promise<void> {
  const sql = postgres(getEnv().databaseUrl, { max: 1 });
  const db = drizzle(sql);
  await migrate(db, { migrationsFolder: new URL('../../drizzle', import.meta.url).pathname });
  await sql.end();
}

// Allow `tsx src/db/migrate.ts`
if (import.meta.url === `file://${process.argv[1]}`) {
  runMigrations()
    .then(() => { console.log('migrations applied'); process.exit(0); })
    .catch((e) => { console.error(e); process.exit(1); });
}
```

- [ ] **Step 5: Update `packages/core/src/index.ts`**

```ts
export const CORE_VERSION = '0.0.0';
export * as schema from './db/schema.js';
export { getDb, closeDb } from './db/client.js';
export { readEnv, getEnv, type Env } from './env.js';
```

- [ ] **Step 6: Generate and apply migrations**

Run (Postgres must be up from Task 2):
```bash
npm run db:generate
npm run db:migrate
```
Expected: a SQL file appears under `packages/core/drizzle/`; migrate prints `migrations applied`.

- [ ] **Step 7: Write the integration test**

Create `packages/core/src/db/schema.integration.test.ts`:

```ts
import { describe, it, expect, afterAll } from 'vitest';
import { getDb, closeDb } from './client.js';
import { tokens } from './schema.js';
import { eq } from 'drizzle-orm';

describe('schema integration (requires local Postgres + migrations)', () => {
  afterAll(async () => { await closeDb(); });

  it('inserts and reads back a token', async () => {
    const db = getDb();
    const ca = 'TEST_' + 'x'.repeat(10);
    await db.delete(tokens).where(eq(tokens.ca, ca));
    await db.insert(tokens).values({ ca, name: 'Test', symbol: 'TST' });
    const rows = await db.select().from(tokens).where(eq(tokens.ca, ca));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.symbol).toBe('TST');
    await db.delete(tokens).where(eq(tokens.ca, ca));
  });
});
```

- [ ] **Step 8: Run the integration test**

Run: `DATABASE_URL=postgres://scanner:scanner@localhost:5433/scanner npx vitest run packages/core/src/db/schema.integration.test.ts`
Expected: PASS (1 test).

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "feat: add Drizzle M0 schema, client, and migrations"
```

---

### Task 4: Domain types + `Result` + `Source` interface

**Files:**
- Create: `packages/core/src/types/domain.ts`, `packages/core/src/adapters/source.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/src/types/domain.test.ts`

**Interfaces:**
- Produces:
  - `Result<T>` = `{status:'ok';data:T;fetchedAt:Date} | {status:'stale';reason:string} | {status:'error';reason:string}`
  - helpers `ok<T>(data,fetchedAt): Result<T>`, `err(reason): Result<never>`, `stale(reason): Result<never>`
  - `DiscoveredToken`, `TokenMetrics`, `TokenSecurity` interfaces
  - `Source` interface

- [ ] **Step 1: Write the failing test**

Create `packages/core/src/types/domain.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { ok, err, stale } from './domain.js';

describe('Result helpers', () => {
  it('ok wraps data + timestamp', () => {
    const d = new Date('2026-07-30T00:00:00Z');
    const r = ok(42, d);
    expect(r).toEqual({ status: 'ok', data: 42, fetchedAt: d });
  });
  it('err carries a reason', () => {
    expect(err('boom')).toEqual({ status: 'error', reason: 'boom' });
  });
  it('stale carries a reason', () => {
    expect(stale('quota')).toEqual({ status: 'stale', reason: 'quota' });
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run packages/core/src/types/domain.test.ts`
Expected: FAIL — cannot find module `./domain.js`.

- [ ] **Step 3: Create `packages/core/src/types/domain.ts`**

```ts
export type Result<T> =
  | { status: 'ok'; data: T; fetchedAt: Date }
  | { status: 'stale'; reason: string }
  | { status: 'error'; reason: string };

export function ok<T>(data: T, fetchedAt: Date): Result<T> {
  return { status: 'ok', data, fetchedAt };
}
export function err(reason: string): Result<never> {
  return { status: 'error', reason };
}
export function stale(reason: string): Result<never> {
  return { status: 'stale', reason };
}

export interface DiscoveredToken {
  ca: string;                       // base token mint address
  name: string;
  symbol: string;
  pairCreatedAt: Date | null;
}

export interface TokenMetrics {
  ca: string;
  priceUsd: number | null;
  mcap: number | null;              // marketCap ?? fdv
  liquidityUsd: number | null;
  volume24h: number | null;
  fetchedAt: Date;
}

export interface TokenSecurity {
  ca: string;
  mintAuthorityRevoked: boolean | null;   // null = could not determine
  freezeAuthorityRevoked: boolean | null;
  top10HolderPct: number | null;           // 0..100
  lpBurnedOrLocked: boolean | null;
  honeypot: boolean | null;
  fetchedAt: Date;
}
```

- [ ] **Step 4: Create `packages/core/src/adapters/source.ts`**

```ts
import type { Result } from '../types/domain.js';

export interface Source<Req, Res> {
  readonly name: string;
  readonly enabled: boolean;
  fetch(req: Req): Promise<Result<Res>>;
}
```

- [ ] **Step 5: Update `packages/core/src/index.ts` (append)**

```ts
export * from './types/domain.js';
export type { Source } from './adapters/source.js';
```

- [ ] **Step 6: Run the test to verify it passes**

Run: `npx vitest run packages/core/src/types/domain.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat: add Result type, domain models, and Source interface"
```

---

### Task 5: Pure hard-gate engine

This is the crown jewel of M0 — pure, deterministic, fully unit-tested.

**Files:**
- Create: `packages/core/src/scoring/gates.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/src/scoring/gates.test.ts`

**Interfaces:**
- Consumes: `TokenSecurity` (Task 4).
- Produces:
  - `type GateStatus = 'pass' | 'fail' | 'unknown'`
  - `interface GateConfig { maxTop10HolderPct: number }`
  - `const DEFAULT_GATE_CONFIG: GateConfig` (`{ maxTop10HolderPct: 25 }`)
  - `interface GateResult { passed: boolean; complete: boolean; gates: {...}; failReasons: string[]; top10HolderPct: number | null }`
  - `function evaluateGates(sec: TokenSecurity, cfg: GateConfig): GateResult`

- [ ] **Step 1: Write the failing tests**

Create `packages/core/src/scoring/gates.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { evaluateGates, DEFAULT_GATE_CONFIG } from './gates.js';
import type { TokenSecurity } from '../types/domain.js';

const base: TokenSecurity = {
  ca: 'X',
  mintAuthorityRevoked: true,
  freezeAuthorityRevoked: true,
  top10HolderPct: 10,
  lpBurnedOrLocked: true,
  honeypot: false,
  fetchedAt: new Date('2026-07-30T00:00:00Z'),
};

describe('evaluateGates', () => {
  it('passes when every gate is favorable', () => {
    const r = evaluateGates(base, DEFAULT_GATE_CONFIG);
    expect(r.passed).toBe(true);
    expect(r.complete).toBe(true);
    expect(r.failReasons).toEqual([]);
    expect(r.gates.mint).toBe('pass');
  });

  it('fails when mint authority is not revoked', () => {
    const r = evaluateGates({ ...base, mintAuthorityRevoked: false }, DEFAULT_GATE_CONFIG);
    expect(r.passed).toBe(false);
    expect(r.gates.mint).toBe('fail');
    expect(r.failReasons).toContain('mint authority not revoked');
  });

  it('fails when freeze authority is not revoked', () => {
    const r = evaluateGates({ ...base, freezeAuthorityRevoked: false }, DEFAULT_GATE_CONFIG);
    expect(r.gates.freeze).toBe('fail');
    expect(r.failReasons).toContain('freeze authority not revoked');
  });

  it('fails when honeypot is detected', () => {
    const r = evaluateGates({ ...base, honeypot: true }, DEFAULT_GATE_CONFIG);
    expect(r.gates.honeypot).toBe('fail');
    expect(r.failReasons).toContain('honeypot behavior detected');
  });

  it('fails when top-10 concentration exceeds the configured threshold', () => {
    const r = evaluateGates({ ...base, top10HolderPct: 40 }, DEFAULT_GATE_CONFIG);
    expect(r.gates.supplyConcentration).toBe('fail');
    expect(r.failReasons.some((x) => x.includes('40'))).toBe(true);
  });

  it('passes concentration exactly at the threshold boundary', () => {
    const r = evaluateGates({ ...base, top10HolderPct: 25 }, DEFAULT_GATE_CONFIG);
    expect(r.gates.supplyConcentration).toBe('pass');
  });

  it('marks unknown (not fail) when a field is null, and reports incomplete', () => {
    const r = evaluateGates({ ...base, lpBurnedOrLocked: null }, DEFAULT_GATE_CONFIG);
    expect(r.gates.lp).toBe('unknown');
    expect(r.complete).toBe(false);
    expect(r.passed).toBe(false); // passed requires ALL gates === 'pass'
  });

  it('respects a custom threshold from config', () => {
    const r = evaluateGates({ ...base, top10HolderPct: 18 }, { maxTop10HolderPct: 15 });
    expect(r.gates.supplyConcentration).toBe('fail');
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run packages/core/src/scoring/gates.test.ts`
Expected: FAIL — cannot find module `./gates.js`.

- [ ] **Step 3: Create `packages/core/src/scoring/gates.ts`**

```ts
import type { TokenSecurity } from '../types/domain.js';

export type GateStatus = 'pass' | 'fail' | 'unknown';

export interface GateConfig {
  /** Max allowed combined top-10 holder percentage (proxy for bundled+sniper supply). */
  maxTop10HolderPct: number;
}

export const DEFAULT_GATE_CONFIG: GateConfig = {
  maxTop10HolderPct: 25,
};

export interface GateResult {
  passed: boolean;    // true only if EVERY gate === 'pass'
  complete: boolean;  // true if NO gate === 'unknown'
  gates: {
    lp: GateStatus;
    mint: GateStatus;
    freeze: GateStatus;
    honeypot: GateStatus;
    supplyConcentration: GateStatus;
  };
  failReasons: string[];
  top10HolderPct: number | null;
}

function boolGate(value: boolean | null, favorableIsTrue = true): GateStatus {
  if (value === null) return 'unknown';
  const favorable = favorableIsTrue ? value === true : value === false;
  return favorable ? 'pass' : 'fail';
}

export function evaluateGates(sec: TokenSecurity, cfg: GateConfig): GateResult {
  const gates = {
    lp: boolGate(sec.lpBurnedOrLocked, true),
    mint: boolGate(sec.mintAuthorityRevoked, true),
    freeze: boolGate(sec.freezeAuthorityRevoked, true),
    honeypot: boolGate(sec.honeypot, false), // favorable when honeypot === false
    supplyConcentration:
      // Treat null OR malformed input (non-finite, <0, >100) as 'unknown' —
      // a hard gate must never read a corrupt value as favorable.
      sec.top10HolderPct === null ||
      !Number.isFinite(sec.top10HolderPct) ||
      sec.top10HolderPct < 0 ||
      sec.top10HolderPct > 100
        ? ('unknown' as GateStatus)
        : sec.top10HolderPct <= cfg.maxTop10HolderPct
          ? ('pass' as GateStatus)
          : ('fail' as GateStatus),
  };

  const failReasons: string[] = [];
  if (gates.lp === 'fail') failReasons.push('LP not locked or burned');
  if (gates.mint === 'fail') failReasons.push('mint authority not revoked');
  if (gates.freeze === 'fail') failReasons.push('freeze authority not revoked');
  if (gates.honeypot === 'fail') failReasons.push('honeypot behavior detected');
  if (gates.supplyConcentration === 'fail') {
    failReasons.push(
      `top-10 holders ${sec.top10HolderPct?.toFixed(1)}% exceeds ${cfg.maxTop10HolderPct}%`,
    );
  }

  const statuses = Object.values(gates);
  return {
    passed: statuses.every((s) => s === 'pass'),
    complete: statuses.every((s) => s !== 'unknown'),
    gates,
    failReasons,
    top10HolderPct: sec.top10HolderPct,
  };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run packages/core/src/scoring/gates.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 5: Export from `packages/core/src/index.ts` (append)**

```ts
export {
  evaluateGates, DEFAULT_GATE_CONFIG,
  type GateStatus, type GateConfig, type GateResult,
} from './scoring/gates.js';
```

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat: add pure hard-gate engine with full unit coverage"
```

---

### Task 6: Postgres-backed token-bucket rate limiter

**Files:**
- Create: `packages/core/src/ratelimit/bucket.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/src/ratelimit/bucket.test.ts`

**Interfaces:**
- Consumes: nothing external (refill math is pure and tested in isolation).
- Produces:
  - `interface BucketState { tokens: number; refilledAt: Date }`
  - `interface BucketConfig { capacity: number; refillPerSec: number }`
  - `function refill(state, cfg, now): BucketState` (pure)
  - `function tryConsume(state, cfg, now, cost=1): { state: BucketState; allowed: boolean }` (pure)

- [ ] **Step 1: Write the failing tests**

Create `packages/core/src/ratelimit/bucket.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { refill, tryConsume } from './bucket.js';

const cfg = { capacity: 10, refillPerSec: 1 };

describe('token bucket (pure)', () => {
  it('refills over elapsed time, capped at capacity', () => {
    const start = new Date('2026-07-30T00:00:00Z');
    const later = new Date('2026-07-30T00:00:05Z'); // +5s
    const s = refill({ tokens: 2, refilledAt: start }, cfg, later);
    expect(s.tokens).toBe(7); // 2 + 5
    expect(s.refilledAt).toEqual(later);
  });

  it('never exceeds capacity', () => {
    const start = new Date('2026-07-30T00:00:00Z');
    const later = new Date('2026-07-30T00:01:00Z'); // +60s
    const s = refill({ tokens: 8, refilledAt: start }, cfg, later);
    expect(s.tokens).toBe(10);
  });

  it('consumes when tokens are available', () => {
    const now = new Date('2026-07-30T00:00:00Z');
    const r = tryConsume({ tokens: 3, refilledAt: now }, cfg, now, 1);
    expect(r.allowed).toBe(true);
    expect(r.state.tokens).toBe(2);
  });

  it('denies when not enough tokens after refill', () => {
    const now = new Date('2026-07-30T00:00:00Z');
    const r = tryConsume({ tokens: 0, refilledAt: now }, cfg, now, 1);
    expect(r.allowed).toBe(false);
    expect(r.state.tokens).toBe(0);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run packages/core/src/ratelimit/bucket.test.ts`
Expected: FAIL — cannot find module `./bucket.js`.

- [ ] **Step 3: Create `packages/core/src/ratelimit/bucket.ts`**

```ts
export interface BucketState {
  tokens: number;
  refilledAt: Date;
}

export interface BucketConfig {
  capacity: number;
  refillPerSec: number;
}

export function refill(state: BucketState, cfg: BucketConfig, now: Date): BucketState {
  const elapsedSec = Math.max(0, (now.getTime() - state.refilledAt.getTime()) / 1000);
  const tokens = Math.min(cfg.capacity, state.tokens + elapsedSec * cfg.refillPerSec);
  return { tokens, refilledAt: now };
}

export function tryConsume(
  state: BucketState,
  cfg: BucketConfig,
  now: Date,
  cost = 1,
): { state: BucketState; allowed: boolean } {
  const refilled = refill(state, cfg, now);
  if (refilled.tokens >= cost) {
    return { state: { ...refilled, tokens: refilled.tokens - cost }, allowed: true };
  }
  return { state: refilled, allowed: false };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run packages/core/src/ratelimit/bucket.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Export from `packages/core/src/index.ts` (append)**

```ts
export {
  refill, tryConsume,
  type BucketState, type BucketConfig,
} from './ratelimit/bucket.js';
```

- [ ] **Step 6: Commit**

```bash
git add -A
git commit -m "feat: add pure token-bucket rate limiter"
```

---

### Task 7: DEX Screener discovery adapter (parse layer + fixture)

**Files:**
- Create: `packages/core/src/adapters/dexscreener.ts`, `packages/core/test/fixtures/dexscreener-tokens.json`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/src/adapters/dexscreener.test.ts`

**Interfaces:**
- Consumes: `DiscoveredToken`, `TokenMetrics`, `Result`, `Source` (Task 4).
- Produces:
  - `function parseTokenPairs(body: unknown, requestedCa: string, now: Date): Result<{ discovered: DiscoveredToken; metrics: TokenMetrics }>`
  - `class DexScreenerAdapter implements Source<string, {discovered; metrics}>` with `name='dexscreener'`, `enabled=true`, and `fetch(ca)` calling `https://api.dexscreener.com/latest/dex/tokens/{ca}`.
  - `const DEXSCREENER_TOKENS_URL = 'https://api.dexscreener.com/latest/dex/tokens'`

- [ ] **Step 1: Create the fixture `packages/core/test/fixtures/dexscreener-tokens.json`**

```json
{
  "schemaVersion": "1.0.0",
  "pairs": [
    {
      "chainId": "solana",
      "dexId": "raydium",
      "pairAddress": "PAIR111",
      "baseToken": { "address": "CA_SOLANA_1", "name": "Rabbit", "symbol": "RBT" },
      "quoteToken": { "address": "So11111111111111111111111111111111111111112", "symbol": "SOL" },
      "priceUsd": "0.00123",
      "liquidity": { "usd": 42000 },
      "volume": { "h24": 150000 },
      "marketCap": 980000,
      "fdv": 1200000,
      "pairCreatedAt": 1751000000000
    },
    {
      "chainId": "ethereum",
      "dexId": "uniswap",
      "pairAddress": "PAIR_ETH",
      "baseToken": { "address": "CA_SOLANA_1", "name": "Rabbit", "symbol": "RBT" },
      "quoteToken": { "address": "WETH", "symbol": "WETH" },
      "priceUsd": "0.00120",
      "liquidity": { "usd": 5000 },
      "volume": { "h24": 1000 },
      "marketCap": 970000,
      "pairCreatedAt": 1751000000000
    }
  ]
}
```

- [ ] **Step 2: Write the failing tests**

Create `packages/core/src/adapters/dexscreener.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseTokenPairs } from './dexscreener.js';

const body = JSON.parse(
  readFileSync(new URL('../../test/fixtures/dexscreener-tokens.json', import.meta.url), 'utf8'),
);
const now = new Date('2026-07-30T00:00:00Z');

describe('parseTokenPairs', () => {
  it('picks the highest-liquidity SOLANA pair and normalizes metrics', () => {
    const r = parseTokenPairs(body, 'CA_SOLANA_1', now);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.data.discovered.ca).toBe('CA_SOLANA_1');
    expect(r.data.discovered.symbol).toBe('RBT');
    expect(r.data.discovered.pairCreatedAt?.getTime()).toBe(1751000000000);
    expect(r.data.metrics.priceUsd).toBeCloseTo(0.00123);
    expect(r.data.metrics.liquidityUsd).toBe(42000);
    expect(r.data.metrics.volume24h).toBe(150000);
    expect(r.data.metrics.mcap).toBe(980000); // marketCap preferred over fdv
    expect(r.data.metrics.fetchedAt).toEqual(now);
  });

  it('ignores non-solana pairs entirely', () => {
    const ethOnly = { pairs: [body.pairs[1]] };
    const r = parseTokenPairs(ethOnly, 'CA_SOLANA_1', now);
    expect(r.status).toBe('error');
  });

  it('returns error when no pairs exist', () => {
    const r = parseTokenPairs({ pairs: [] }, 'CA_SOLANA_1', now);
    expect(r.status).toBe('error');
  });

  it('falls back to fdv when marketCap is absent', () => {
    const noMcap = { pairs: [{ ...body.pairs[0], marketCap: undefined }] };
    const r = parseTokenPairs(noMcap, 'CA_SOLANA_1', now);
    expect(r.status).toBe('ok');
    if (r.status !== 'ok') return;
    expect(r.data.metrics.mcap).toBe(1200000);
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run packages/core/src/adapters/dexscreener.test.ts`
Expected: FAIL — cannot find module `./dexscreener.js`.

- [ ] **Step 4: Create `packages/core/src/adapters/dexscreener.ts`**

```ts
import type { Source } from './source.js';
import {
  ok, err, type Result, type DiscoveredToken, type TokenMetrics,
} from '../types/domain.js';

export const DEXSCREENER_TOKENS_URL = 'https://api.dexscreener.com/latest/dex/tokens';

interface DsPair {
  chainId?: string;
  baseToken?: { address?: string; name?: string; symbol?: string };
  priceUsd?: string;
  liquidity?: { usd?: number };
  volume?: { h24?: number };
  marketCap?: number;
  fdv?: number;
  pairCreatedAt?: number;
}

function num(v: unknown): number | null {
  const n = typeof v === 'string' ? parseFloat(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : null;
}

export function parseTokenPairs(
  body: unknown,
  requestedCa: string,
  now: Date,
): Result<{ discovered: DiscoveredToken; metrics: TokenMetrics }> {
  const pairs = (body as { pairs?: DsPair[] })?.pairs ?? [];
  const solPairs = pairs.filter(
    (p) => p.chainId === 'solana' && p.baseToken?.address === requestedCa,
  );
  if (solPairs.length === 0) return err(`no solana pair for ${requestedCa}`);

  // Prefer the deepest-liquidity pair as the canonical metrics source.
  const best = solPairs.reduce((a, b) =>
    (b.liquidity?.usd ?? 0) > (a.liquidity?.usd ?? 0) ? b : a,
  );

  const discovered: DiscoveredToken = {
    ca: requestedCa,
    name: best.baseToken?.name ?? '',
    symbol: best.baseToken?.symbol ?? '',
    pairCreatedAt: best.pairCreatedAt ? new Date(best.pairCreatedAt) : null,
  };
  const metrics: TokenMetrics = {
    ca: requestedCa,
    priceUsd: num(best.priceUsd),
    mcap: best.marketCap ?? best.fdv ?? null,
    liquidityUsd: best.liquidity?.usd ?? null,
    volume24h: best.volume?.h24 ?? null,
    fetchedAt: now,
  };
  return ok({ discovered, metrics }, now);
}

export class DexScreenerAdapter
  implements Source<string, { discovered: DiscoveredToken; metrics: TokenMetrics }>
{
  readonly name = 'dexscreener';
  readonly enabled = true;

  async fetch(ca: string): Promise<Result<{ discovered: DiscoveredToken; metrics: TokenMetrics }>> {
    try {
      const res = await globalThis.fetch(`${DEXSCREENER_TOKENS_URL}/${ca}`);
      if (!res.ok) return err(`dexscreener HTTP ${res.status}`);
      const body = await res.json();
      return parseTokenPairs(body, ca, new Date());
    } catch (e) {
      return err(`dexscreener fetch failed: ${(e as Error).message}`);
    }
  }
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run packages/core/src/adapters/dexscreener.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 6: Export from `packages/core/src/index.ts` (append)**

```ts
export {
  DexScreenerAdapter, parseTokenPairs, DEXSCREENER_TOKENS_URL,
} from './adapters/dexscreener.js';
```

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat: add DEX Screener discovery adapter with fixture-tested parser"
```

---

### Task 8: Helius security adapter (parse layer + fixture)

**Files:**
- Create: `packages/core/src/adapters/helius.ts`, `packages/core/test/fixtures/helius-asset.json`, `packages/core/test/fixtures/helius-largest.json`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/src/adapters/helius.test.ts`

**Interfaces:**
- Consumes: `TokenSecurity`, `Result`, `Source` (Task 4).
- Produces:
  - `function parseAssetAuthorities(getAssetResult: unknown): { mintAuthorityRevoked: boolean | null; freezeAuthorityRevoked: boolean | null }`
  - `function computeTop10Pct(largestAccounts: unknown, uiTotalSupply: number | null): number | null`
  - `function buildSecurity(ca, authorities, top10Pct, now): TokenSecurity` (sets `lpBurnedOrLocked=null`, `honeypot=null` — not derivable from these calls in M0)
  - `class HeliusAdapter implements Source<string, TokenSecurity>` (`name='helius'`, `enabled = !!apiKey`)

- [ ] **Step 1: Create fixture `packages/core/test/fixtures/helius-asset.json`**

```json
{
  "jsonrpc": "2.0",
  "id": "1",
  "result": {
    "id": "CA_SOLANA_1",
    "token_info": {
      "supply": 1000000000000,
      "decimals": 6,
      "mint_authority": null,
      "freeze_authority": null
    }
  }
}
```

*Note: `supply` 1e12 with `decimals` 6 gives a `uiTotalSupply` of 1,000,000 — coherent with the largest-accounts fixture below (two holders totalling 200,000 ui = 20%).*

- [ ] **Step 2: Create fixture `packages/core/test/fixtures/helius-largest.json`**

```json
{
  "jsonrpc": "2.0",
  "id": "1",
  "result": {
    "context": { "slot": 1 },
    "value": [
      { "address": "H1", "amount": "150000000000", "decimals": 6, "uiAmount": 150000 },
      { "address": "H2", "amount": "50000000000", "decimals": 6, "uiAmount": 50000 }
    ]
  }
}
```

*Note: `uiAmount` values are token units; with a `uiTotalSupply` of 1,000,000 the two holders = 20%.*

- [ ] **Step 3: Write the failing tests**

Create `packages/core/src/adapters/helius.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseAssetAuthorities, computeTop10Pct, buildSecurity } from './helius.js';

const asset = JSON.parse(
  readFileSync(new URL('../../test/fixtures/helius-asset.json', import.meta.url), 'utf8'),
);
const largest = JSON.parse(
  readFileSync(new URL('../../test/fixtures/helius-largest.json', import.meta.url), 'utf8'),
);

describe('parseAssetAuthorities', () => {
  it('reports revoked when authorities are null', () => {
    const a = parseAssetAuthorities(asset.result);
    expect(a.mintAuthorityRevoked).toBe(true);
    expect(a.freezeAuthorityRevoked).toBe(true);
  });

  it('reports NOT revoked when an authority address is present', () => {
    const withAuth = { token_info: { mint_authority: 'SomeAddr', freeze_authority: null } };
    const a = parseAssetAuthorities(withAuth);
    expect(a.mintAuthorityRevoked).toBe(false);
    expect(a.freezeAuthorityRevoked).toBe(true);
  });

  it('returns null when token_info is missing', () => {
    const a = parseAssetAuthorities({});
    expect(a.mintAuthorityRevoked).toBeNull();
    expect(a.freezeAuthorityRevoked).toBeNull();
  });
});

describe('computeTop10Pct', () => {
  it('sums the top-10 holder uiAmounts as a percent of supply', () => {
    // 150000 + 50000 = 200000 of 1,000,000 supply = 20%
    const pct = computeTop10Pct(largest.result.value, 1_000_000);
    expect(pct).toBeCloseTo(20);
  });

  it('returns null when supply is null or zero', () => {
    expect(computeTop10Pct(largest.result.value, null)).toBeNull();
    expect(computeTop10Pct(largest.result.value, 0)).toBeNull();
  });
});

describe('buildSecurity', () => {
  it('assembles TokenSecurity, leaving lp/honeypot unknown in M0', () => {
    const now = new Date('2026-07-30T00:00:00Z');
    const sec = buildSecurity(
      'CA_SOLANA_1',
      { mintAuthorityRevoked: true, freezeAuthorityRevoked: true },
      20,
      now,
    );
    expect(sec.ca).toBe('CA_SOLANA_1');
    expect(sec.mintAuthorityRevoked).toBe(true);
    expect(sec.top10HolderPct).toBe(20);
    expect(sec.lpBurnedOrLocked).toBeNull();
    expect(sec.honeypot).toBeNull();
    expect(sec.fetchedAt).toEqual(now);
  });
});
```

- [ ] **Step 4: Run the tests to verify they fail**

Run: `npx vitest run packages/core/src/adapters/helius.test.ts`
Expected: FAIL — cannot find module `./helius.js`.

- [ ] **Step 5: Create `packages/core/src/adapters/helius.ts`**

```ts
import type { Source } from './source.js';
import { ok, err, type Result, type TokenSecurity } from '../types/domain.js';

interface TokenInfo {
  supply?: number;
  decimals?: number;
  mint_authority?: string | null;
  freeze_authority?: string | null;
}

export function parseAssetAuthorities(getAssetResult: unknown): {
  mintAuthorityRevoked: boolean | null;
  freezeAuthorityRevoked: boolean | null;
} {
  const info = (getAssetResult as { token_info?: TokenInfo } | undefined)?.token_info;
  if (!info) return { mintAuthorityRevoked: null, freezeAuthorityRevoked: null };
  const mint =
    'mint_authority' in info ? info.mint_authority == null : null;
  const freeze =
    'freeze_authority' in info ? info.freeze_authority == null : null;
  return { mintAuthorityRevoked: mint, freezeAuthorityRevoked: freeze };
}

/** Pure: convert raw on-chain supply + decimals into UI (human) token units. */
export function deriveUiSupply(
  supply: number | null | undefined,
  decimals: number | null | undefined,
): number | null {
  if (supply == null) return null;
  return supply / Math.pow(10, decimals ?? 0);
}

interface LargestAccount { uiAmount?: number }

export function computeTop10Pct(
  largestAccounts: unknown,
  uiTotalSupply: number | null,
): number | null {
  if (!uiTotalSupply || uiTotalSupply <= 0) return null;
  const accounts = (largestAccounts as LargestAccount[]) ?? [];
  const top10 = accounts.slice(0, 10).reduce((sum, a) => sum + (a.uiAmount ?? 0), 0);
  return (top10 / uiTotalSupply) * 100;
}

export function buildSecurity(
  ca: string,
  authorities: { mintAuthorityRevoked: boolean | null; freezeAuthorityRevoked: boolean | null },
  top10HolderPct: number | null,
  now: Date,
): TokenSecurity {
  return {
    ca,
    mintAuthorityRevoked: authorities.mintAuthorityRevoked,
    freezeAuthorityRevoked: authorities.freezeAuthorityRevoked,
    top10HolderPct,
    lpBurnedOrLocked: null, // not derivable from getAsset/getTokenLargestAccounts in M0
    honeypot: null,         // requires simulation; deferred past M0
    fetchedAt: now,
  };
}

export class HeliusAdapter implements Source<string, TokenSecurity> {
  readonly name = 'helius';
  readonly enabled: boolean;
  constructor(private readonly apiKey: string | null) {
    this.enabled = !!apiKey;
  }

  private rpcUrl(): string {
    return `https://mainnet.helius-rpc.com/?api-key=${this.apiKey}`;
  }

  private async rpc(method: string, params: unknown): Promise<unknown> {
    const res = await globalThis.fetch(this.rpcUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: '1', method, params }),
    });
    if (!res.ok) throw new Error(`helius HTTP ${res.status}`);
    const json = (await res.json()) as { result?: unknown; error?: { message?: string } };
    if (json.error) throw new Error(`helius RPC error: ${json.error.message}`);
    return json.result;
  }

  async fetch(ca: string): Promise<Result<TokenSecurity>> {
    if (!this.enabled) return err('helius disabled: no api key');
    try {
      const now = new Date();
      const asset = await this.rpc('getAsset', { id: ca });
      const authorities = parseAssetAuthorities(asset);
      const info = (asset as { token_info?: TokenInfo } | undefined)?.token_info;
      const uiSupply = deriveUiSupply(info?.supply, info?.decimals);

      const largest = (await this.rpc('getTokenLargestAccounts', [ca])) as {
        value?: { uiAmount?: number }[];
      };
      const top10 = computeTop10Pct(largest?.value ?? [], uiSupply);

      return ok(buildSecurity(ca, authorities, top10, now), now);
    } catch (e) {
      return err(`helius fetch failed: ${(e as Error).message}`);
    }
  }
}
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run packages/core/src/adapters/helius.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 7: Export from `packages/core/src/index.ts` (append)**

```ts
export {
  HeliusAdapter, parseAssetAuthorities, computeTop10Pct, buildSecurity, deriveUiSupply,
} from './adapters/helius.js';
```

- [ ] **Step 8: Commit**

```bash
git add -A
git commit -m "feat: add Helius security adapter with fixture-tested parsers"
```

---

### Task 9: Persistence repo (upsert token, insert snapshot, insert safety, store raw)

**Files:**
- Create: `packages/core/src/repo/snapshots.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/src/repo/snapshots.integration.test.ts`

**Interfaces:**
- Consumes: `getDb` (Task 3), schema tables (Task 3), `DiscoveredToken`/`TokenMetrics` (Task 4), `GateResult` (Task 5).
- Produces:
  - `async function upsertToken(t: DiscoveredToken): Promise<void>`
  - `async function insertSnapshot(m: TokenMetrics, source: string): Promise<void>`
  - `async function insertSafety(ca: string, gate: GateResult, ts: Date): Promise<void>`
  - `async function storeRaw(source: string, endpoint: string, tokenCa: string | null, body: unknown): Promise<void>`

- [ ] **Step 1: Create `packages/core/src/repo/snapshots.ts`**

```ts
import { sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { tokens, tokenSnapshots, safetyChecks, rawResponses } from '../db/schema.js';
import type { DiscoveredToken, TokenMetrics } from '../types/domain.js';
import type { GateResult } from '../scoring/gates.js';

export async function upsertToken(t: DiscoveredToken): Promise<void> {
  const db = getDb();
  await db
    .insert(tokens)
    .values({
      ca: t.ca,
      name: t.name,
      symbol: t.symbol,
      pairCreatedAt: t.pairCreatedAt,
    })
    .onConflictDoUpdate({
      target: tokens.ca,
      set: { name: t.name, symbol: t.symbol, pairCreatedAt: t.pairCreatedAt },
    });
}

export async function insertSnapshot(m: TokenMetrics, source: string): Promise<void> {
  await getDb().insert(tokenSnapshots).values({
    tokenCa: m.ca,
    ts: m.fetchedAt,
    priceUsd: m.priceUsd,
    mcap: m.mcap,
    liquidityUsd: m.liquidityUsd,
    volume24h: m.volume24h,
    holderCount: null,
    source,
  });
}

export async function insertSafety(ca: string, gate: GateResult, ts: Date): Promise<void> {
  await getDb().insert(safetyChecks).values({
    tokenCa: ca,
    ts,
    lpLockedOrBurned: gate.gates.lp,
    mintRevoked: gate.gates.mint,
    freezeRevoked: gate.gates.freeze,
    honeypot: gate.gates.honeypot,
    supplyConcentration: gate.gates.supplyConcentration,
    top10HolderPct: gate.top10HolderPct,
    passed: gate.passed,
    failReasons: gate.failReasons,
  });
}

export async function storeRaw(
  source: string,
  endpoint: string,
  tokenCa: string | null,
  body: unknown,
): Promise<void> {
  await getDb().insert(rawResponses).values({
    source,
    endpoint,
    tokenCa,
    ts: new Date(),
    body: body as object,
  });
}

/** Delete raw_responses older than 7 days (TTL enforcement). */
export async function pruneRawResponses(): Promise<void> {
  await getDb().execute(sql`DELETE FROM raw_responses WHERE ts < now() - interval '7 days'`);
}
```

- [ ] **Step 2: Write the integration test**

Create `packages/core/src/repo/snapshots.integration.test.ts`:

```ts
import { describe, it, expect, afterAll } from 'vitest';
import { getDb, closeDb } from '../db/client.js';
import { tokens, tokenSnapshots, safetyChecks } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { upsertToken, insertSnapshot, insertSafety } from './snapshots.js';
import { evaluateGates, DEFAULT_GATE_CONFIG } from '../scoring/gates.js';

const ca = 'INTEG_CA_1';
const now = new Date('2026-07-30T00:00:00Z');

describe('snapshots repo (requires local Postgres + migrations)', () => {
  afterAll(async () => {
    const db = getDb();
    await db.delete(safetyChecks).where(eq(safetyChecks.tokenCa, ca));
    await db.delete(tokenSnapshots).where(eq(tokenSnapshots.tokenCa, ca));
    await db.delete(tokens).where(eq(tokens.ca, ca));
    await closeDb();
  });

  it('upserts a token idempotently', async () => {
    await upsertToken({ ca, name: 'A', symbol: 'A', pairCreatedAt: null });
    await upsertToken({ ca, name: 'B', symbol: 'B', pairCreatedAt: null });
    const rows = await getDb().select().from(tokens).where(eq(tokens.ca, ca));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.symbol).toBe('B');
  });

  it('inserts a snapshot row', async () => {
    await insertSnapshot(
      { ca, priceUsd: 1, mcap: 2, liquidityUsd: 3, volume24h: 4, fetchedAt: now },
      'dexscreener',
    );
    const rows = await getDb().select().from(tokenSnapshots).where(eq(tokenSnapshots.tokenCa, ca));
    expect(rows.length).toBeGreaterThanOrEqual(1);
  });

  it('inserts a safety row derived from the gate engine', async () => {
    const gate = evaluateGates(
      { ca, mintAuthorityRevoked: false, freezeAuthorityRevoked: true,
        top10HolderPct: 10, lpBurnedOrLocked: true, honeypot: false, fetchedAt: now },
      DEFAULT_GATE_CONFIG,
    );
    await insertSafety(ca, gate, now);
    const rows = await getDb().select().from(safetyChecks).where(eq(safetyChecks.tokenCa, ca));
    expect(rows[0]?.passed).toBe(false);
    expect(rows[0]?.mintRevoked).toBe('fail');
  });
});
```

- [ ] **Step 3: Run the integration test**

Run: `DATABASE_URL=postgres://scanner:scanner@localhost:5433/scanner npx vitest run packages/core/src/repo/snapshots.integration.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 4: Export from `packages/core/src/index.ts` (append)**

```ts
export {
  upsertToken, insertSnapshot, insertSafety, storeRaw, pruneRawResponses,
} from './repo/snapshots.js';
```

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: add persistence repo for tokens/snapshots/safety/raw"
```

---

### Task 10: Candidate / failed-safety queries

**Files:**
- Create: `packages/core/src/queries/tokens.ts`
- Modify: `packages/core/src/index.ts`
- Test: `packages/core/src/queries/tokens.integration.test.ts`

**Interfaces:**
- Consumes: `getDb`, schema (Task 3).
- Produces:
  - `interface SafetyRow { ca: string; symbol: string; passed: boolean; failReasons: string[]; top10HolderPct: number | null; ts: Date }`
  - `async function latestSafetyByToken(): Promise<SafetyRow[]>` — one row per token, its most recent safety check
  - `async function failedSafetyList(): Promise<SafetyRow[]>` — latest-per-token where `passed=false`
  - `async function passedSafetyList(): Promise<SafetyRow[]>` — latest-per-token where `passed=true`

- [ ] **Step 1: Create `packages/core/src/queries/tokens.ts`**

```ts
import { sql } from 'drizzle-orm';
import { getDb } from '../db/client.js';

export interface SafetyRow {
  ca: string;
  symbol: string;
  passed: boolean;
  failReasons: string[];
  top10HolderPct: number | null;
  ts: Date;
}

/**
 * Latest safety check per token, joined to token identity.
 * Uses DISTINCT ON to take the most recent row per token_ca.
 */
export async function latestSafetyByToken(): Promise<SafetyRow[]> {
  const rows = await getDb().execute(sql`
    SELECT DISTINCT ON (s.token_ca)
      s.token_ca AS ca,
      t.symbol   AS symbol,
      s.passed   AS passed,
      s.fail_reasons AS fail_reasons,
      s.top10_holder_pct AS top10_holder_pct,
      s.ts AS ts
    FROM safety_checks s
    JOIN tokens t ON t.ca = s.token_ca
    ORDER BY s.token_ca, s.ts DESC
  `);
  return (rows as unknown as any[]).map((r) => ({
    ca: r.ca,
    symbol: r.symbol,
    passed: r.passed,
    failReasons: r.fail_reasons ?? [],
    top10HolderPct: r.top10_holder_pct,
    ts: new Date(r.ts),
  }));
}

export async function failedSafetyList(): Promise<SafetyRow[]> {
  return (await latestSafetyByToken()).filter((r) => !r.passed);
}

export async function passedSafetyList(): Promise<SafetyRow[]> {
  return (await latestSafetyByToken()).filter((r) => r.passed);
}
```

- [ ] **Step 2: Write the integration test**

Create `packages/core/src/queries/tokens.integration.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { getDb, closeDb } from '../db/client.js';
import { tokens, safetyChecks } from '../db/schema.js';
import { eq } from 'drizzle-orm';
import { latestSafetyByToken, failedSafetyList } from './tokens.js';

const ca = 'QUERY_CA_1';

describe('safety queries (requires local Postgres + migrations)', () => {
  beforeAll(async () => {
    const db = getDb();
    await db.delete(safetyChecks).where(eq(safetyChecks.tokenCa, ca));
    await db.delete(tokens).where(eq(tokens.ca, ca));
    await db.insert(tokens).values({ ca, name: 'Q', symbol: 'Q' });
    // older row: passed=true ; newer row: passed=false -> latest should win
    await db.insert(safetyChecks).values({
      tokenCa: ca, ts: new Date('2026-07-30T00:00:00Z'),
      lpLockedOrBurned: 'pass', mintRevoked: 'pass', freezeRevoked: 'pass',
      honeypot: 'pass', supplyConcentration: 'pass', top10HolderPct: 10,
      passed: true, failReasons: [],
    });
    await db.insert(safetyChecks).values({
      tokenCa: ca, ts: new Date('2026-07-30T01:00:00Z'),
      lpLockedOrBurned: 'pass', mintRevoked: 'fail', freezeRevoked: 'pass',
      honeypot: 'pass', supplyConcentration: 'pass', top10HolderPct: 10,
      passed: false, failReasons: ['mint authority not revoked'],
    });
  });

  afterAll(async () => {
    const db = getDb();
    await db.delete(safetyChecks).where(eq(safetyChecks.tokenCa, ca));
    await db.delete(tokens).where(eq(tokens.ca, ca));
    await closeDb();
  });

  it('returns the most recent safety row per token', async () => {
    const rows = (await latestSafetyByToken()).filter((r) => r.ca === ca);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.passed).toBe(false);
    expect(rows[0]?.failReasons).toContain('mint authority not revoked');
  });

  it('includes the token in the failed list', async () => {
    const failed = (await failedSafetyList()).filter((r) => r.ca === ca);
    expect(failed).toHaveLength(1);
  });
});
```

- [ ] **Step 3: Run the integration test**

Run: `DATABASE_URL=postgres://scanner:scanner@localhost:5433/scanner npx vitest run packages/core/src/queries/tokens.integration.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 4: Export from `packages/core/src/index.ts` (append)**

```ts
export {
  latestSafetyByToken, failedSafetyList, passedSafetyList, type SafetyRow,
} from './queries/tokens.js';
```

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: add latest-per-token safety queries (failed/passed lists)"
```

---

### Task 11: Discovery + enrichment jobs

**Files:**
- Create: `apps/workers/src/jobs/discovery.ts`, `apps/workers/src/jobs/enrichment.ts`
- Test: `apps/workers/src/jobs/discovery.test.ts`

**Interfaces:**
- Consumes: `DexScreenerAdapter`, `HeliusAdapter`, repo functions, `evaluateGates`, `DEFAULT_GATE_CONFIG`, `getEnv`.
- Produces:
  - `async function runDiscoveryOnce(cas: string[], adapter: DexScreenerAdapter): Promise<{ processed: number; errors: number }>`
  - `async function runEnrichmentOnce(cas: string[], adapter: HeliusAdapter): Promise<{ processed: number; gatedFail: number }>`
  - The candidate seed-CA list for M0: `DISCOVERY_SEED_CAS` env (comma-separated) OR a documented default; discovery of *brand-new* pairs via profiles feed is a follow-on within M0 Step below.

- [ ] **Step 1: Write the failing test (pure control-flow, adapter injected)**

Create `apps/workers/src/jobs/discovery.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest';
import { runDiscoveryOnce } from './discovery.js';
import { ok, err } from '@scanner/core';

vi.mock('@scanner/core', async (orig) => {
  const actual = await orig<typeof import('@scanner/core')>();
  return {
    ...actual,
    upsertToken: vi.fn(async () => {}),
    insertSnapshot: vi.fn(async () => {}),
    storeRaw: vi.fn(async () => {}),
  };
});

describe('runDiscoveryOnce', () => {
  it('counts processed and errors based on adapter results', async () => {
    const now = new Date();
    const adapter = {
      name: 'dexscreener',
      enabled: true,
      fetch: vi.fn(async (ca: string) =>
        ca === 'GOOD'
          ? ok(
              {
                discovered: { ca, name: 'G', symbol: 'G', pairCreatedAt: null },
                metrics: { ca, priceUsd: 1, mcap: 1, liquidityUsd: 1, volume24h: 1, fetchedAt: now },
              },
              now,
            )
          : err('no pair'),
      ),
    } as any;

    const res = await runDiscoveryOnce(['GOOD', 'BAD'], adapter);
    expect(res.processed).toBe(1);
    expect(res.errors).toBe(1);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run apps/workers/src/jobs/discovery.test.ts`
Expected: FAIL — cannot find module `./discovery.js`.

- [ ] **Step 3: Create `apps/workers/src/jobs/discovery.ts`**

```ts
import {
  DexScreenerAdapter, upsertToken, insertSnapshot, storeRaw, getEnv,
} from '@scanner/core';

/** Process a set of candidate CAs through DEX Screener into tokens + snapshots. */
export async function runDiscoveryOnce(
  cas: string[],
  adapter: DexScreenerAdapter,
): Promise<{ processed: number; errors: number }> {
  let processed = 0;
  let errors = 0;
  for (const ca of cas) {
    const r = await adapter.fetch(ca);
    if (r.status !== 'ok') { errors++; continue; }
    try {
      await storeRaw('dexscreener', 'tokens', ca, { ca });
      await upsertToken(r.data.discovered);
      await insertSnapshot(r.data.metrics, 'dexscreener');
      processed++;
    } catch (e) {
      // One bad write must not sink the whole batch — count and continue.
      errors++;
      console.error(`discovery write failed for ${ca}:`, (e as Error).message);
    }
  }
  return { processed, errors };
}

function seedCas(): string[] {
  const raw = process.env.DISCOVERY_SEED_CAS ?? '';
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

// Entrypoint: `npm run discovery`
if (import.meta.url === `file://${process.argv[1]}`) {
  getEnv(); // validate DATABASE_URL early
  const cas = seedCas();
  if (cas.length === 0) {
    console.error('Set DISCOVERY_SEED_CAS=comma,separated,mints for M0 discovery');
    process.exit(1);
  }
  const { closeDb } = await import('@scanner/core');
  runDiscoveryOnce(cas, new DexScreenerAdapter())
    .then(async (r) => { console.log('discovery', r); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
```

- [ ] **Step 4: Create `apps/workers/src/jobs/enrichment.ts`**

```ts
import {
  HeliusAdapter, evaluateGates, DEFAULT_GATE_CONFIG,
  insertSafety, storeRaw, getEnv,
} from '@scanner/core';

/** Run Helius security + hard gates for a set of CAs, writing safety_checks. */
export async function runEnrichmentOnce(
  cas: string[],
  adapter: HeliusAdapter,
): Promise<{ processed: number; gatedFail: number; errors: number }> {
  let processed = 0;
  let gatedFail = 0;
  let errors = 0;
  for (const ca of cas) {
    const r = await adapter.fetch(ca);
    if (r.status !== 'ok') continue;
    try {
      await storeRaw('helius', 'getAsset+largest', ca, { ca });
      const gate = evaluateGates(r.data, DEFAULT_GATE_CONFIG);
      await insertSafety(ca, gate, r.fetchedAt);
      processed++;
      if (!gate.passed) gatedFail++;
    } catch (e) {
      // One bad write must not sink the whole batch — count and continue.
      errors++;
      console.error(`enrichment write failed for ${ca}:`, (e as Error).message);
    }
  }
  return { processed, gatedFail, errors };
}

function seedCas(): string[] {
  const raw = process.env.DISCOVERY_SEED_CAS ?? '';
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

// Entrypoint: `npm run enrichment`
if (import.meta.url === `file://${process.argv[1]}`) {
  const env = getEnv();
  const adapter = new HeliusAdapter(env.heliusApiKey);
  if (!adapter.enabled) { console.error('Set HELIUS_API_KEY to run enrichment'); process.exit(1); }
  const { closeDb } = await import('@scanner/core');
  runEnrichmentOnce(seedCas(), adapter)
    .then(async (r) => { console.log('enrichment', r); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
```

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx vitest run apps/workers/src/jobs/discovery.test.ts`
Expected: PASS (1 test).

- [ ] **Step 6: Live smoke (manual, optional but recommended)**

Run (uses a well-known Solana mint; requires Postgres + Helius key):
```bash
DISCOVERY_SEED_CAS=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v npm run discovery
DISCOVERY_SEED_CAS=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v npm run enrichment
```
Expected: `discovery { processed: 1, errors: 0 }` and `enrichment { processed: 1, gatedFail: ... }`. (USDC has revoked mint authority historically false — the point is the pipeline runs end-to-end and writes rows.)

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat: add discovery and enrichment jobs (adapter-injected, testable)"
```

---

### Task 12: Orchestrator (interval scheduler) + inspection CLI

**Files:**
- Create: `apps/workers/src/orchestrator.ts`, `apps/workers/src/cli/list.ts`
- Test: `apps/workers/src/orchestrator.test.ts`

**Interfaces:**
- Consumes: `runDiscoveryOnce`, `runEnrichmentOnce`, adapters, `getEnv`, `failedSafetyList`, `passedSafetyList`, `pruneRawResponses`.
- Produces:
  - `function computeNextRun(lastRun: Date | null, intervalMs: number, now: Date): Date` (pure)
  - `function dueNow(nextRun: Date | null, now: Date): boolean` (pure)
  - orchestrator loop entrypoint that runs discovery every 90s and enrichment every 10min over the seed CAs, pruning raw responses hourly.

- [ ] **Step 1: Write the failing tests (pure scheduling helpers)**

Create `apps/workers/src/orchestrator.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import { computeNextRun, dueNow } from './orchestrator.js';

describe('scheduling helpers', () => {
  it('computeNextRun adds interval to now', () => {
    const now = new Date('2026-07-30T00:00:00Z');
    expect(computeNextRun(null, 90_000, now).getTime()).toBe(now.getTime() + 90_000);
  });

  it('dueNow is true when nextRun is null', () => {
    expect(dueNow(null, new Date())).toBe(true);
  });

  it('dueNow is true when now >= nextRun', () => {
    const t = new Date('2026-07-30T00:00:00Z');
    expect(dueNow(t, t)).toBe(true);
    expect(dueNow(t, new Date(t.getTime() + 1))).toBe(true);
  });

  it('dueNow is false before nextRun', () => {
    const t = new Date('2026-07-30T00:00:10Z');
    expect(dueNow(t, new Date('2026-07-30T00:00:00Z'))).toBe(false);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run apps/workers/src/orchestrator.test.ts`
Expected: FAIL — cannot find module `./orchestrator.js`.

- [ ] **Step 3: Create `apps/workers/src/orchestrator.ts`**

```ts
import {
  DexScreenerAdapter, HeliusAdapter, getEnv, pruneRawResponses,
} from '@scanner/core';
import { runDiscoveryOnce } from './jobs/discovery.js';
import { runEnrichmentOnce } from './jobs/enrichment.js';

export function computeNextRun(_lastRun: Date | null, intervalMs: number, now: Date): Date {
  return new Date(now.getTime() + intervalMs);
}

export function dueNow(nextRun: Date | null, now: Date): boolean {
  if (nextRun === null) return true;
  return now.getTime() >= nextRun.getTime();
}

function seedCas(): string[] {
  return (process.env.DISCOVERY_SEED_CAS ?? '')
    .split(',').map((s) => s.trim()).filter(Boolean);
}

const DISCOVERY_INTERVAL_MS = 90_000;   // 90s
const ENRICHMENT_INTERVAL_MS = 600_000; // 10min
const PRUNE_INTERVAL_MS = 3_600_000;    // 1h

// Entrypoint: `npm run orchestrator`
if (import.meta.url === `file://${process.argv[1]}`) {
  const env = getEnv();
  const cas = seedCas();
  if (cas.length === 0) { console.error('Set DISCOVERY_SEED_CAS'); process.exit(1); }
  const dex = new DexScreenerAdapter();
  const helius = new HeliusAdapter(env.heliusApiKey);

  let nextDiscovery: Date | null = null;
  let nextEnrichment: Date | null = null;
  let nextPrune: Date | null = null;

  console.log(`orchestrator started; ${cas.length} seed CAs`);
  // Simple interval loop. Under PM2 in prod this becomes the single long-lived process.
  setInterval(() => { void tick(); }, 5_000);

  async function tick(): Promise<void> {
    const now = new Date();
    try {
      if (dueNow(nextDiscovery, now)) {
        const r = await runDiscoveryOnce(cas, dex);
        console.log(new Date().toISOString(), 'discovery', r);
        nextDiscovery = computeNextRun(now, DISCOVERY_INTERVAL_MS, now);
      }
      if (helius.enabled && dueNow(nextEnrichment, now)) {
        const r = await runEnrichmentOnce(cas, helius);
        console.log(new Date().toISOString(), 'enrichment', r);
        nextEnrichment = computeNextRun(now, ENRICHMENT_INTERVAL_MS, now);
      }
      if (dueNow(nextPrune, now)) {
        await pruneRawResponses();
        nextPrune = computeNextRun(now, PRUNE_INTERVAL_MS, now);
      }
    } catch (e) {
      console.error('tick error', (e as Error).message);
    }
  }
}
```

- [ ] **Step 4: Create `apps/workers/src/cli/list.ts`**

```ts
import { failedSafetyList, passedSafetyList, closeDb, getEnv } from '@scanner/core';

// Entrypoint: `npm run list -- [failed|passed]`
getEnv();
const mode = process.argv[2] ?? 'failed';
const fn = mode === 'passed' ? passedSafetyList : failedSafetyList;

fn()
  .then(async (rows) => {
    console.log(`${mode} safety (${rows.length}):`);
    for (const r of rows) {
      console.log(
        `  ${r.symbol.padEnd(8)} ${r.ca}  top10=${r.top10HolderPct?.toFixed(1) ?? '?'}%  ` +
        `${r.passed ? 'PASS' : 'FAIL: ' + r.failReasons.join('; ')}`,
      );
    }
    await closeDb();
    process.exit(0);
  })
  .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run apps/workers/src/orchestrator.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 6: Full-suite + typecheck gate**

Run:
```bash
npm run typecheck
npm test
```
Expected: `tsc -b` clean; all unit tests pass. (Integration tests need `DATABASE_URL` set + Postgres up; run them with the env var as shown in Tasks 3/9/10.)

- [ ] **Step 7: End-to-end verification (M0 Definition of Done)**

Run (Postgres up, Helius key set):
```bash
DISCOVERY_SEED_CAS=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v,So11111111111111111111111111111111111111112 npm run orchestrator
# let it run a few minutes, Ctrl-C, then:
npm run list -- failed
npm run list -- passed
```
Expected: orchestrator logs discovery/enrichment counts; `list` prints the gated (failed) and candidate (passed) lists with reasons. This satisfies M0's DoD: data collected + gated list queryable. (Leaving it running ~48h fulfills the "48h of clean data" bar.)

- [ ] **Step 8: Commit**

```bash
git add -A
git commit -m "feat: add orchestrator scheduler and inspection CLI (M0 complete)"
```

---

## Self-Review

**1. Spec coverage (against `2026-07-30-meme-scanner-architecture-design.md` §9 M0 + supporting sections):**
- Docker Postgres — Task 2. ✓
- Monorepo/npm workspaces (§1) — Task 1. ✓
- Drizzle schema for M0 tables `tokens`, `token_snapshots`, `safety_checks`, `raw_responses`, `job_state` (§2) — Task 3. ✓
- `Result` + `Source` interface, adapters never throw (§3) — Tasks 4, 7, 8. ✓
- DEX Screener discovery adapter (real, keyless) (§3) — Task 7. ✓
- Helius security adapter; holders/authorities derived from Helius (§0, §3) — Task 8. ✓
- Pure hard-gate engine, thresholds in config, no magic numbers (§4, Global Constraints) — Task 5. ✓
- Postgres-backed token-bucket rate limiter (§3) — Task 6 (pure logic; wiring into live calls is a documented M1 follow-on since M0 runs a small fixed seed set well under any quota). ✓ (see Deviations)
- raw_responses persisted + 7-day TTL (§3, Global Constraints) — Task 9 (`storeRaw`, `pruneRawResponses`). ✓
- "Failed safety" list queryable (§9 DoD) — Task 10 + Task 12 CLI. ✓
- Orchestrator runnable as one process, interval scheduling via helpers (§0, §3) — Task 12. ✓
- Freshness honesty: every snapshot/safety row stores its `ts`/`fetchedAt` (§8) — Tasks 3, 9. ✓

**2. Placeholder scan:** No "TBD/TODO/handle edge cases" placeholders. Every code step includes full code; every test step includes real assertions. ✓

**3. Type consistency:** `Result<T>`, `DiscoveredToken`, `TokenMetrics`, `TokenSecurity`, `GateResult`, `GateConfig`, `SafetyRow`, `BucketState`/`BucketConfig` names and signatures are identical across the tasks that define and consume them. Adapter method is `fetch(...)` everywhere; repo functions `upsertToken/insertSnapshot/insertSafety/storeRaw` match between Task 9 (definition) and Task 11 (use). ✓

**Deviations from spec, called out honestly:**
- **Rate limiter is built and unit-tested (Task 6) but not yet inserted into the live adapter call paths.** M0's seed-CA discovery makes a tiny, fixed number of calls per cycle — far under DEX Screener/Helius free limits — so wiring the bucket into every call is deferred to M1 (when enrichment fans out to many shortlisted tokens and rate control actually bites). The `job_state.bucket_*` columns exist now so no migration is needed later.
- **Discovery uses a `DISCOVERY_SEED_CAS` seed list, not an automatic "brand-new pairs" firehose.** DEX Screener's keyless surface cleanly supports token lookup by address; a robust new-pair discovery feed (token-profiles polling) is a small M0/M1 follow-on. Seeding proves the full pipeline (discover → snapshot → gate → query) end-to-end, which is M0's purpose. This is noted so the reviewer knows it's a deliberate scope line, not an omission.
- **`lpBurnedOrLocked` and `honeypot` are recorded as `unknown` in M0** (not derivable from `getAsset`/`getTokenLargestAccounts`). The gate engine handles `unknown` explicitly (Task 5). Real LP-lock and honeypot checks arrive with RugCheck/simulation in a later milestone, per spec §10.

## Post-M0 whole-branch review fixes

The final whole-branch review found three Important cross-cutting issues the per-task reviews missed. All fixed before merge:

1. **Raw responses now store the real external body.** Tasks 7/8's original job code passed a `{ ca }` stub to `storeRaw`, defeating the table's re-scoring purpose. Fix: `DexScreenerAdapter.fetch` now returns `{ discovered, metrics, raw }` and `HeliusAdapter.fetch` returns `{ security, raw }` (raw = the actual API JSON); the discovery/enrichment jobs persist `r.data.raw`. Parser unit tests (`parseTokenPairs`, `parseAssetAuthorities`, etc.) are unaffected — they test the pure parsers, not `fetch`.
2. **Enrichment counts adapter errors.** `runEnrichmentOnce` now does `errors++` on a `status === 'error'` adapter result instead of a silent `continue`, matching discovery's observability.
3. **Enrichment is FK-safe standalone.** New repo fn `ensureTokenExists(ca)` = `insert({ ca }).onConflictDoNothing()` (creates a bare identity row without clobbering discovery-populated name/symbol) is called before `insertSafety`, so running enrichment before discovery no longer FK-violates.
