import { sql, inArray } from 'drizzle-orm';
import { getDb } from '../db/client.js';
import { tokens } from '../db/schema.js';
import type { GmgnStatsRow } from '../repo/walletStats.js';

export interface DashboardRow {
  ca: string; name: string; symbol: string;
  pairCreatedAt: Date | null; firstSeenAt: Date; watchlist: boolean;
  narrativeNote: string | null; narrativeScore: number | null;
  priceUsd: number | null; mcap: number | null; liquidityUsd: number | null; volume24h: number | null;
  athMcapObserved: number | null;
  snapshotTs: Date | null;
  conviction: number | null; subScores: Record<string, number> | null; availability: unknown | null;
  completeness: unknown | null; gates: unknown | null; scoreTs: Date | null;
  momentum6h: number | null;
  hardFail: boolean | null;
  safetyPassed: boolean | null; failReasons: string[]; top10HolderPct: number | null; safetyTs: Date | null;
  imageUrl: string | null; txns24h: number | null; trackedWallets: number | null;
  accumStatus: string | null;
  postDumpStatus: string | null;
  /** Strict zone-watch definition (2026-08-06 amendment): latest post-dump check is
   *  'fail', drawdown criterion is 'met' (in-band), and every violated criterion is
   *  confined to {higherLow, maStructure} — i.e. the ONLY thing missing is bottoming
   *  structure. Any other violation (ATH size, liquidity, volume, GMGN caps) means this
   *  stays false and the row stays hidden from the Post-Dump tab. */
  postDumpZoneWatch: boolean | null;
  wsLatest: GmgnStatsRow | null; wsPrev: GmgnStatsRow | null;
  birdeyeHolders: number | null; vBuy24hUsd: number | null; buys24h: number | null;
  beBuys24h: number | null;
  watchlistedAt: Date | null; watchPriceUsd: number | null;
}

// Correlated-subquery joins: latest snapshot, latest score, latest safety per token.
const BASE = sql`
  SELECT
    t.ca, t.name, t.symbol, t.pair_created_at AS "pairCreatedAt", t.first_seen_at AS "firstSeenAt",
    t.watchlist, t.narrative_note AS "narrativeNote", t.narrative_score AS "narrativeScore",
    t.image_url AS "imageUrl",
    t.watchlisted_at AS "watchlistedAt", t.watch_price_usd AS "watchPriceUsd",
    -- Parity with the postDump engine's observedAthMcap: GREATEST(high-water,
    -- full-retention snapshot max). Reading only ath_mcap_observed here understated or
    -- blanked the column for tokens whose peak lives only in snapshot history and hasn't
    -- been backfilled into the high-water column yet (I3). NULLIF guards mcap 0 (not a
    -- real ATH) so the column stays NULL, not 0, when neither side has data.
    NULLIF(GREATEST(
      COALESCE(t.ath_mcap_observed, 0),
      COALESCE((SELECT max(s3.mcap) FROM token_snapshots s3 WHERE s3.token_ca = t.ca), 0)
    ), 0) AS "athMcapObserved",
    sn.price_usd AS "priceUsd", sn.mcap, sn.liquidity_usd AS "liquidityUsd", sn.volume_24h AS "volume24h",
    sn.txns_24h AS "txns24h",
    sn.ts AS "snapshotTs",
    sc.conviction, sc.sub_scores AS "subScores", sc.availability, sc.completeness, sc.gates, sc.ts AS "scoreTs",
    CASE WHEN sc6.ts IS NULL OR sc6.ts = sc.ts THEN NULL
         ELSE sc.conviction - sc6.conviction END AS "momentum6h",
    sc.hard_fail AS "hardFail",
    sf.passed AS "safetyPassed", sf.fail_reasons AS "failReasons", sf.top10_holder_pct AS "top10HolderPct",
    sf.ts AS "safetyTs",
    tw.n AS "trackedWallets",
    ac.status AS "accumStatus",
    pd.status AS "postDumpStatus",
    pd.zone_watch AS "postDumpZoneWatch",
    hs.holders AS "birdeyeHolders",
    sn.buys_24h AS "buys24h",
    ws1.ts AS "wsLatestTs", ws1.top_holders_pct AS "wsLatestTop10", ws1.bundler_pct AS "wsLatestBundler",
    ws1.phishing_pct AS "wsLatestPhishing", ws1.insiders_pct AS "wsLatestInsiders",
    ws1.holders AS "wsLatestHolders", ws1.fresh_wallets AS "wsLatestFresh", ws1.bundled_wallets AS "wsLatestBundled",
    ws1.dev_pct AS "wsLatestDev", ws1.snipers_pct AS "wsLatestSnipers", ws1.rug_pct AS "wsLatestRug",
    ws1.total_fees_sol AS "wsLatestFees", ws1.ath_mcap AS "wsLatestAth",
    ws2.ts AS "wsPrevTs", ws2.fresh_wallets AS "wsPrevFresh", ws2.bundled_wallets AS "wsPrevBundled",
    ws2.top_holders_pct AS "wsPrevTop10", ws2.bundler_pct AS "wsPrevBundlerP", ws2.phishing_pct AS "wsPrevPhishing",
    ws2.insiders_pct AS "wsPrevInsiders", ws2.holders AS "wsPrevHolders",
    ws2.dev_pct AS "wsPrevDev", ws2.snipers_pct AS "wsPrevSnipers", ws2.rug_pct AS "wsPrevRug",
    ws2.total_fees_sol AS "wsPrevFees", ws2.ath_mcap AS "wsPrevAth",
    be.v_buy AS "vBuy24hUsd", be.be_buys24h AS "beBuys24h"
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
  LEFT JOIN LATERAL (
    SELECT h.conviction, h.ts FROM score_history h
    WHERE h.token_ca = t.ca AND h.ts >= now() - interval '6 hours'
    ORDER BY h.ts ASC LIMIT 1
  ) sc6 ON true
  LEFT JOIN LATERAL (
    SELECT count(DISTINCT e.wallet)::int AS n FROM wallet_events e
    JOIN wallets w ON w.address = e.wallet AND w.active = true
    WHERE e.token_ca = t.ca
  ) tw ON true
  LEFT JOIN LATERAL (
    SELECT a.status FROM accumulation_checks a WHERE a.token_ca = t.ca ORDER BY a.ts DESC LIMIT 1
  ) ac ON true
  LEFT JOIN LATERAL (
    SELECT p.status,
      (p.status = 'fail'
       AND p.criteria->'drawdown'->>'status' = 'met'
       AND NOT EXISTS (
         SELECT 1 FROM jsonb_each(p.criteria) k
         WHERE k.value->>'status' = 'violated' AND k.key NOT IN ('higherLow', 'maStructure')
       )) AS zone_watch
    FROM post_dump_checks p WHERE p.token_ca = t.ca ORDER BY p.ts DESC, p.id DESC LIMIT 1
  ) pd ON true
  LEFT JOIN LATERAL (
    SELECT h.holders FROM holder_samples h WHERE h.token_ca = t.ca ORDER BY h.ts DESC LIMIT 1
  ) hs ON true
  LEFT JOIN LATERAL (
    SELECT * FROM wallet_stats w WHERE w.token_ca = t.ca ORDER BY w.ts DESC, w.id DESC LIMIT 1
  ) ws1 ON true
  LEFT JOIN LATERAL (
    SELECT * FROM wallet_stats w WHERE w.token_ca = t.ca ORDER BY w.ts DESC, w.id DESC OFFSET 1 LIMIT 1
  ) ws2 ON true
  LEFT JOIN LATERAL (
    SELECT (r.body->'data'->>'vBuy24hUSD')::float AS v_buy,
           (r.body->'data'->>'buy24h')::float AS be_buys24h
    FROM raw_responses r
    WHERE r.source = 'birdeye' AND r.endpoint = 'token_overview' AND r.token_ca = t.ca
    ORDER BY r.ts DESC LIMIT 1
  ) be ON true
`;

function mapRow(r: any): DashboardRow {
  const {
    wsLatestTs, wsLatestTop10, wsLatestBundler, wsLatestPhishing, wsLatestInsiders,
    wsLatestHolders, wsLatestFresh, wsLatestBundled,
    wsLatestDev, wsLatestSnipers, wsLatestRug, wsLatestFees, wsLatestAth,
    wsPrevTs, wsPrevFresh, wsPrevBundled, wsPrevTop10, wsPrevBundlerP, wsPrevPhishing,
    wsPrevInsiders, wsPrevHolders,
    wsPrevDev, wsPrevSnipers, wsPrevRug, wsPrevFees, wsPrevAth,
    ...rest
  } = r;
  return {
    ...rest,
    pairCreatedAt: r.pairCreatedAt ? new Date(r.pairCreatedAt) : null,
    firstSeenAt: new Date(r.firstSeenAt),
    watchlistedAt: r.watchlistedAt ? new Date(r.watchlistedAt) : null,
    snapshotTs: r.snapshotTs ? new Date(r.snapshotTs) : null,
    scoreTs: r.scoreTs ? new Date(r.scoreTs) : null,
    safetyTs: r.safetyTs ? new Date(r.safetyTs) : null,
    failReasons: r.failReasons ?? [],
    wsLatest: wsLatestTs == null ? null : {
      ts: new Date(wsLatestTs),
      topHoldersPct: wsLatestTop10, bundlerPct: wsLatestBundler,
      phishingPct: wsLatestPhishing, insidersPct: wsLatestInsiders,
      holders: wsLatestHolders, freshWallets: wsLatestFresh, bundledWallets: wsLatestBundled,
      devPct: wsLatestDev, snipersPct: wsLatestSnipers, rugPct: wsLatestRug,
      totalFeesSol: wsLatestFees, athMcap: wsLatestAth,
    },
    wsPrev: wsPrevTs == null ? null : {
      ts: new Date(wsPrevTs),
      topHoldersPct: wsPrevTop10, bundlerPct: wsPrevBundlerP,
      phishingPct: wsPrevPhishing, insidersPct: wsPrevInsiders,
      holders: wsPrevHolders, freshWallets: wsPrevFresh, bundledWallets: wsPrevBundled,
      devPct: wsPrevDev, snipersPct: wsPrevSnipers, rugPct: wsPrevRug,
      totalFeesSol: wsPrevFees, athMcap: wsPrevAth,
    },
  };
}

export async function dashboardRows(limit = 200): Promise<DashboardRow[]> {
  const n = Math.max(1, Math.min(1000, Math.floor(limit)));
  const rows = await getDb().execute(
    sql`${BASE}
      WHERE t.watchlist = true
         OR EXISTS (SELECT 1 FROM token_snapshots sx
                    WHERE sx.token_ca = t.ca AND sx.ts > now() - interval '48 hours')
      ORDER BY sc.conviction DESC NULLS LAST LIMIT ${n}`,
  );
  return (rows as unknown as any[]).map(mapRow);
}

/** The /watchlist page: every starred token, uncapped by conviction (starring a token
 *  is the strongest user signal there is — it must never fall out of view). */
export async function watchlistRows(): Promise<DashboardRow[]> {
  const rows = await getDb().execute(
    sql`${BASE} WHERE t.watchlist = true
      ORDER BY t.watchlisted_at DESC NULLS LAST LIMIT 500`,
  );
  return (rows as unknown as any[]).map(mapRow);
}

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

/**
 * Post-dump-mode dashboard: EVERY active-universe token whose latest post-dump status is
 * 'pass' or 'unchecked', PLUS zone-watch rows (fail, but in-band and missing only bottoming
 * structure — see `postDumpZoneWatch` on `DashboardRow`) — deliberately NOT capped to the
 * top-200-by-conviction window. Post-dump candidates are by definition low-conviction (deep
 * drawdown, thin recent history) so the top-200 window would hide them entirely — same
 * rationale as `accumDashboardRows`. Other 'fail' rows are excluded outright (nothing useful
 * to show); 'pass' sorts before 'unchecked' before zone-watch, ties broken by conviction.
 */
export async function postDumpDashboardRows(): Promise<DashboardRow[]> {
  const rows = await getDb().execute(
    sql`${BASE}
      WHERE (t.watchlist = true
         OR EXISTS (SELECT 1 FROM token_snapshots sx
                    WHERE sx.token_ca = t.ca AND sx.ts > now() - interval '48 hours'))
        AND (pd.status IN ('pass', 'unchecked') OR pd.zone_watch)
      ORDER BY CASE WHEN pd.status = 'pass' THEN 2 WHEN pd.status = 'unchecked' THEN 1 ELSE 0 END DESC,
        sc.conviction DESC NULLS LAST
      LIMIT 500`,
  );
  return (rows as unknown as any[]).map(mapRow);
}

export async function countTokens(): Promise<number> {
  const rows = await getDb().execute(sql`SELECT count(*)::int AS n FROM tokens`);
  return ((rows as unknown as any[])[0]?.n as number) ?? 0;
}

export async function tokenDetail(ca: string): Promise<DashboardRow | null> {
  const rows = await getDb().execute(sql`${BASE} WHERE t.ca = ${ca} LIMIT 1`);
  const arr = rows as unknown as any[];
  return arr[0] ? mapRow(arr[0]) : null;
}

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

/**
 * Bounded set of CAs worth refreshing/scoring: watchlisted or snapshotted in the last 48h.
 * Rotates on last refresh *attempt* (see markRefreshAttempts), not last successful snapshot:
 * delisted tokens never earn a new snapshot, so snapshot-based ordering left them
 * permanently stalest and they clogged the entire capped head, starving live tokens.
 *
 * M5 minor: a starred token with no snapshot in 48h is dead (delisted/rugged) and would
 * otherwise squat the refresh head forever purely by virtue of t.watchlist = true, starving
 * live tokens exactly like the delisted case above. Priority is starred-AND-ALIVE first;
 * a dead star falls back to competing on last_refresh_at like everyone else.
 */
export async function activeRefreshSet(cap = 150): Promise<string[]> {
  const n = Math.max(1, Math.min(1000, Math.floor(cap)));
  const rows = await getDb().execute(sql`
    SELECT t.ca FROM tokens t
    WHERE t.watchlist = true
       OR EXISTS (SELECT 1 FROM token_snapshots s
                  WHERE s.token_ca = t.ca AND s.ts > now() - interval '48 hours')
    ORDER BY (t.watchlist AND EXISTS (
                SELECT 1 FROM token_snapshots sf
                WHERE sf.token_ca = t.ca AND sf.ts > now() - interval '48 hours'
              )) DESC,
      t.last_refresh_at ASC NULLS FIRST
    LIMIT ${n}
  `);
  return (rows as unknown as any[]).map((r) => r.ca as string);
}

/** Enrichment targets: active-universe tokens with NO safety row first, then stalest safety, capped. */
export async function enrichmentTargets(cap = 40): Promise<string[]> {
  const n = Math.max(1, Math.min(500, Math.floor(cap)));
  const rows = await getDb().execute(sql`
    SELECT t.ca,
      (SELECT max(f.ts) FROM safety_checks f WHERE f.token_ca = t.ca) AS last_safety
    FROM tokens t
    WHERE t.watchlist = true
       OR EXISTS (SELECT 1 FROM token_snapshots s
                  WHERE s.token_ca = t.ca AND s.ts > now() - interval '48 hours')
    ORDER BY (SELECT max(f.ts) FROM safety_checks f WHERE f.token_ca = t.ca) ASC NULLS FIRST
    LIMIT ${n}
  `);
  return (rows as unknown as any[]).map((r) => r.ca as string);
}

/**
 * Holder-sampler targets: active-universe tokens (latest snapshot <48h) whose latest
 * snapshot mcap falls in [mcapMin, mcapMax], plus watchlisted tokens regardless of band
 * (still restricted to the active universe -- no fresh snapshot means no fresh mcap to
 * band against). Ordered least-recently-holder-sampled first so a capped per-cycle batch
 * rotates through the whole target set over time; never-sampled tokens sort first.
 */
export async function holderSamplerTargets(cap: number, mcapMin: number, mcapMax: number): Promise<string[]> {
  const n = Math.max(1, Math.min(500, Math.floor(cap)));
  const rows = await getDb().execute(sql`
    SELECT t.ca
    FROM tokens t
    JOIN LATERAL (
      SELECT s.mcap FROM token_snapshots s WHERE s.token_ca = t.ca ORDER BY s.ts DESC LIMIT 1
    ) sn ON true
    WHERE EXISTS (SELECT 1 FROM token_snapshots sx
                  WHERE sx.token_ca = t.ca AND sx.ts > now() - interval '48 hours')
      AND (t.watchlist = true OR (sn.mcap >= ${mcapMin} AND sn.mcap <= ${mcapMax}))
    ORDER BY (SELECT max(h.ts) FROM holder_samples h WHERE h.token_ca = t.ca) ASC NULLS FIRST
    LIMIT ${n}
  `);
  return (rows as unknown as any[]).map((r) => r.ca as string);
}

/**
 * gmgn-stats tier targets: active universe (snapshot <48h) ∪ watchlist, rotated by
 * last ATTEMPT (NULLS FIRST) so never-tried tokens go first and blocked ones can't
 * clog the capped head. ~20/10min ⇒ full universe every ~16h.
 * Ceiling is a safety clamp, not a semantic cap — production callers pass 20; it's
 * raised to 5000 so tests can request the full active universe deterministically.
 */
export async function gmgnStatsTargets(cap = 20): Promise<string[]> {
  const n = Math.max(1, Math.min(5000, Math.floor(cap)));
  const rows = await getDb().execute(sql`
    SELECT t.ca FROM tokens t
    WHERE t.watchlist = true
       OR EXISTS (SELECT 1 FROM token_snapshots s
                  WHERE s.token_ca = t.ca AND s.ts > now() - interval '48 hours')
    ORDER BY t.last_gmgn_attempt_at ASC NULLS FIRST
    LIMIT ${n}
  `);
  return (rows as unknown as any[]).map((r) => r.ca as string);
}

/** Subset of the given CAs that do NOT yet exist in tokens (intake dedupe). */
export async function filterUnknownCas(cas: string[]): Promise<string[]> {
  if (cas.length === 0) return [];
  const known = await getDb().select({ ca: tokens.ca }).from(tokens).where(inArray(tokens.ca, cas));
  const knownSet = new Set(known.map((r) => r.ca));
  return cas.filter((ca) => !knownSet.has(ca));
}
