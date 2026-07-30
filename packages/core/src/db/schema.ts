import {
  pgTable, text, timestamp, doublePrecision, integer, boolean,
  jsonb, serial, index,
} from 'drizzle-orm/pg-core';

export const tokens = pgTable('tokens', {
  ca: text('ca').primaryKey(),                    // base token mint address
  name: text('name').notNull().default(''),
  symbol: text('symbol').notNull().default(''),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
  pairCreatedAt: timestamp('pair_created_at', { withTimezone: true }),
  watchlist: boolean('watchlist').notNull().default(false),
  narrativeNote: text('narrative_note'),
  narrativeScore: doublePrecision('narrative_score'),
  discoverySource: text('discovery_source').notNull().default('seed'),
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
  hardFail: boolean('hard_fail').notNull().default(false),
  configVersion: text('config_version').notNull().references(() => configVersions.version),
}, (t) => ({
  byTokenTs: index('score_history_token_ts_idx').on(t.tokenCa, t.ts),
}));
