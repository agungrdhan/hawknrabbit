export const CORE_VERSION = '0.0.0';
export * as schema from './db/schema.js';
export { getDb, closeDb } from './db/client.js';
export { readEnv, getEnv, type Env } from './env.js';
export * from './types/domain.js';
export type { Source } from './adapters/source.js';
export {
  evaluateGates, DEFAULT_GATE_CONFIG,
  type GateStatus, type GateConfig, type GateResult,
} from './scoring/gates.js';
export {
  refill, tryConsume,
  type BucketState, type BucketConfig,
} from './ratelimit/bucket.js';
export {
  DexScreenerAdapter, parseTokenPairs, DEXSCREENER_TOKENS_URL,
  parseTokenFeed, parseTokenPairsMulti, DEXSCREENER_PROFILES_URL, DEXSCREENER_BOOSTS_URL,
} from './adapters/dexscreener.js';
export {
  HeliusAdapter, parseAssetAuthorities, computeTop10Pct, buildSecurity, deriveUiSupply,
  parsePumpFunCreates, PUMPFUN_PROGRAM, parseWalletSwaps, type WalletSwap,
} from './adapters/helius.js';
export {
  BirdeyeAdapter, parseTokenOverview, parsePriceHistory, type BirdeyeTokenOverviewResult,
} from './adapters/birdeye.js';
export { GmgnAdapter, parseTokenStats, type GmgnTokenStats, type GmgnAdapterOpts } from './adapters/gmgn.js';
export {
  upsertToken, insertSnapshot, insertSafety, storeRaw, pruneRawResponses, pruneOldRows, markRefreshAttempts,
  ensureTokenExists,
} from './repo/snapshots.js';
export {
  latestSafetyByToken, failedSafetyList, passedSafetyList, type SafetyRow,
} from './queries/tokens.js';
export {
  configVersions, scoreHistory, wallets, walletEvents, alerts, holderSamples, accumulationChecks,
} from './db/schema.js';
export {
  insertHolderSample, insertAccumulationCheck, latestHolderSampleAges,
} from './repo/accumulation.js';
export {
  insertWalletStats, markGmgnAttempts, type GmgnStatsRow,
} from './repo/walletStats.js';
export {
  DEFAULT_V1_CONFIG, DEFAULT_V2_CONFIG, DEFAULT_V3_CONFIG, DEFAULT_V4_CONFIG, DEFAULT_V5_CONFIG, DEFAULT_V6_CONFIG,
  DEFAULT_ACCUMULATION_CONFIG, DEFAULT_QUALITY_CONFIG, DEFAULT_POSTDUMP_CONFIG, DEFAULT_POSTDUMP_CONFIG_V6,
  tierScore, ageScore,
  type ScoringConfig, type SubScoreKey, type Tier, type AgeBand, type AccumulationConfig, type QualityConfig,
  type PostDumpConfig,
} from './scoring/config.js';
export {
  detectAccumulation,
  pctChange, drawdownFromPeak, isConsolidating, hasHigherLows, hasLowerLows,
  evaluatePriceCondition, evaluateHoldersCondition, evaluateBuyersCondition,
  evaluateNetBuyCondition, evaluateTopWalletsCondition, evaluateLiquidityCondition,
  type AccumSeriesPoint, type AccumInput, type AccumCondition, type AccumulationResult,
} from './scoring/accumulation.js';
export {
  localMinima, movingAverage, maStructureShare,
} from './scoring/priceStructure.js';
export {
  computeScore, scanScore, structureScore, onchainScore,
  type ScoreInput, type ScoreResult, type ScoreSnapshotInput,
} from './scoring/score.js';
export {
  evaluateQuality,
  type CriterionKey, type CriterionStatus, type QualityInput, type QualityResult,
} from './scoring/quality.js';
export {
  evaluatePostDump,
  type PostDumpKey, type PostDumpCriterionStatus, type PostDumpInput, type PostDumpResult,
} from './scoring/postdump.js';
export { getActiveConfig, __resetConfigCache } from './scoring/config.js';
export { seedConfig } from './db/seed.js';
export { insertScore } from './repo/scores.js';
export {
  dashboardRows, accumDashboardRows, postDumpDashboardRows, tokenDetail, scoringInput, countTokens,
  activeRefreshSet, filterUnknownCas,
  enrichmentTargets, holderSamplerTargets, gmgnStatsTargets, watchlistRows,
  type DashboardRow, type ScoringInputRow,
} from './queries/dashboard.js';
export {
  accumulationTargets, accumulationSeries, latestAccumStatuses, recentAccumTransitions,
  latestAccumulationCheck,
  type AccumRow,
} from './queries/accumulation.js';
export {
  tokenSeries, sparklines, type SeriesPoint, type TokenSeries,
} from './queries/series.js';
export {
  postDumpSeries, postDumpTargets, type PostDumpSeriesData,
} from './queries/postdump.js';
export {
  insertPostDumpCheck, latestPostDumpCheck,
} from './repo/postDumpChecks.js';
export { updateNarrative, type NarrativeUpdate } from './repo/narrative.js';
export { setWatchlist } from './repo/watchlist.js';
export {
  upsertWallet, setWalletActive, deleteWallet, listWallets, updateWalletCursor, insertWalletEvents,
  type WalletRow,
} from './repo/wallets.js';
export {
  walletStats, recentWalletEvents, walletTokenAggregates, tokenTrackedWallets, recentBuyEvents,
  harvestCandidates, rankHarvestCandidates,
  type WalletTokenStat, type WalletEventRow, type TokenWalletAgg,
} from './queries/wallets.js';
export { momentumBreakouts, watchlistSafetyBreaks } from './queries/alerts.js';
export {
  evaluateConvergence, evaluateMomentum, evaluateSafetyBreak, evaluateAccumulationTransitions,
  formatAlertMessage,
  DEFAULT_ALERT_CONFIG,
  type AlertCandidate, type AlertConfig,
} from './alerts/evaluators.js';
export { telegramEnabled, sendTelegram } from './alerts/telegram.js';
export {
  insertAlerts, listAlerts, ackAlert, unreadAlertCount, type AlertRow,
} from './repo/alerts.js';
export {
  applyAthBackfill, markAthBackfillAttempt, athBackfillTargets,
} from './repo/athBackfill.js';
