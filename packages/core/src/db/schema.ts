import {
  pgTable, text, timestamp, doublePrecision, integer, boolean,
  jsonb, serial, index, uniqueIndex,
} from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';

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
  imageUrl: text('image_url'),
  // last time discovery *attempted* a refresh (stamped even when DEX Screener returns
  // no pairs). The refresh set rotates on this, not on last successful snapshot —
  // otherwise dead tokens stay maximally stale and permanently clog the capped head.
  lastRefreshAt: timestamp('last_refresh_at', { withTimezone: true }),
  // last time the gmgn-stats tier ATTEMPTED this token (stamped success-or-not) — the
  // rotation keys on attempts so blocked/missing tokens can't clog the capped head
  // (same lesson as lastRefreshAt).
  lastGmgnAttemptAt: timestamp('last_gmgn_attempt_at', { withTimezone: true }),
  // Monotonic high-water mcap (migration 0011), maintained by insertSnapshot on every
  // non-null-mcap snapshot. Survives snapshot pruning -- raw max(token_snapshots.mcap)
  // decays as rows fall out of the 14d retention window, so this is the only durable
  // "true" all-time-high once a token's early peak ages past 14 days.
  athMcapObserved: doublePrecision('ath_mcap_observed'),
  // set once when the Birdeye lifetime-ATH backfill has run for this token (any usable
  // response, even empty history). Pre-tracking peaks are immutable and post-tracking
  // peaks arrive via the snapshot high-water update, so a stamped token is never refetched.
  athBackfilledAt: timestamp('ath_backfilled_at', { withTimezone: true }),
  // ★ baseline: set by setWatchlist(on) from the latest snapshot price at star time;
  // cleared on unstar. Re-starring starts a fresh baseline. Null price at star time
  // stays null (honest '—' multiple) — never backfilled retroactively.
  watchlistedAt: timestamp('watchlisted_at', { withTimezone: true }),
  watchPriceUsd: doublePrecision('watch_price_usd'),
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
  txns24h: integer('txns_24h'),
  buys24h: integer('buys_24h'),
  sells24h: integer('sells_24h'),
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
  // Partial index for the dashboard `be` lateral (queries/dashboard.ts), which filters
  // raw_responses on source/endpoint/token_ca and orders by ts DESC per token. Without
  // this, that lateral is a full seq scan of raw_responses per dashboard row (C1: 95ms ->
  // 1.86s at scale). Scoped to birdeye token_overview rows only -- the only rows that
  // lateral ever reads.
  birdeyeOverviewIdx: index('raw_responses_birdeye_overview_idx')
    .on(t.tokenCa, t.ts.desc())
    .where(sql`source = 'birdeye' AND endpoint = 'token_overview'`),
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

export const wallets = pgTable('wallets', {
  address: text('address').primaryKey(),
  label: text('label').notNull().default(''),
  source: text('source').notNull().default('manual'),
  tags: jsonb('tags').$type<string[]>().notNull().default([]),
  active: boolean('active').notNull().default(true),
  lastProcessedSig: text('last_processed_sig'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const walletEvents = pgTable('wallet_events', {
  id: serial('id').primaryKey(),
  wallet: text('wallet').notNull().references(() => wallets.address),
  tokenCa: text('token_ca').notNull(),
  ts: timestamp('ts', { withTimezone: true }).notNull(),
  side: text('side').notNull(), // 'buy' | 'sell'
  solAmount: doublePrecision('sol_amount').notNull(),
  tokenAmount: doublePrecision('token_amount').notNull(),
  txSig: text('tx_sig').notNull(),
}, (t) => ({
  bySig: uniqueIndex('wallet_events_sig_idx').on(t.txSig),
  byToken: index('wallet_events_token_ts_idx').on(t.tokenCa, t.ts),
  byWallet: index('wallet_events_wallet_ts_idx').on(t.wallet, t.ts),
}));

export const alerts = pgTable('alerts', {
  id: serial('id').primaryKey(),
  type: text('type').notNull(), // 'convergence' | 'momentum' | 'safety_break' | 'accumulation'
  tokenCa: text('token_ca').notNull(),
  ts: timestamp('ts', { withTimezone: true }).notNull().defaultNow(),
  payload: jsonb('payload').notNull(),
  acknowledged: boolean('acknowledged').notNull().default(false),
  dedupKey: text('dedup_key').notNull(),
}, (t) => ({
  byDedup: uniqueIndex('alerts_dedup_idx').on(t.dedupKey),
  byTs: index('alerts_ts_idx').on(t.ts),
}));

export const holderSamples = pgTable('holder_samples', {
  id: serial('id').primaryKey(),
  tokenCa: text('token_ca').notNull(),
  ts: timestamp('ts', { withTimezone: true }).notNull().defaultNow(),
  holders: integer('holders').notNull(),
}, (t) => ({ byTokenTs: index('holder_samples_token_ts_idx').on(t.tokenCa, t.ts) }));

export const accumulationChecks = pgTable('accumulation_checks', {
  id: serial('id').primaryKey(),
  tokenCa: text('token_ca').notNull(),
  ts: timestamp('ts', { withTimezone: true }).notNull().defaultNow(),
  status: text('status').notNull(), // none|watch|accumulation|high_confidence
  conditions: jsonb('conditions').notNull(),
  redFlags: jsonb('red_flags').$type<string[]>().notNull().default([]),
  windowH: integer('window_h').notNull(),
}, (t) => ({ byTokenTs: index('accum_token_ts_idx').on(t.tokenCa, t.ts) }));

export const walletStats = pgTable('wallet_stats', {
  id: serial('id').primaryKey(),
  tokenCa: text('token_ca').notNull(),
  ts: timestamp('ts', { withTimezone: true }).notNull().defaultNow(),
  topHoldersPct: doublePrecision('top_holders_pct'),
  bundlerPct: doublePrecision('bundler_pct'),
  phishingPct: doublePrecision('phishing_pct'),
  insidersPct: doublePrecision('insiders_pct'),
  holders: integer('holders'),
  freshWallets: integer('fresh_wallets'),
  bundledWallets: integer('bundled_wallets'),
  devPct: doublePrecision('dev_pct'),
  snipersPct: doublePrecision('snipers_pct'),
  rugPct: doublePrecision('rug_pct'),
  totalFeesSol: doublePrecision('total_fees_sol'),
  athMcap: doublePrecision('ath_mcap'),
}, (t) => ({ byTokenTs: index('wallet_stats_token_ts_idx').on(t.tokenCa, t.ts) }));

export const postDumpChecks = pgTable('post_dump_checks', {
  id: serial('id').primaryKey(),
  tokenCa: text('token_ca').notNull(),
  ts: timestamp('ts', { withTimezone: true }).notNull().defaultNow(),
  status: text('status').notNull(), // 'pass' | 'fail' | 'unchecked'
  criteria: jsonb('criteria').notNull(),
  athRef: jsonb('ath_ref'), // { source: 'gmgn'|'observed', mcap: number } | null
  windowH: integer('window_h').notNull(),
}, (t) => ({ byTokenTs: index('post_dump_token_ts_idx').on(t.tokenCa, t.ts) }));
