import {
  evaluateQuality, getActiveConfig, DEFAULT_QUALITY_CONFIG, sparklines,
  type DashboardRow, type QualityResult,
} from '@scanner/core';

// Extracted from apps/web/app/api/tokens/route.ts (M5) so the same enrichment
// pipeline can be reused by other routes -- behavior is byte-identical to what
// the tokens route did inline; see that route's tests/build as the guard.
export type EnrichedRow = DashboardRow & {
  quality: Omit<QualityResult, 'criteria'>;
  spark: number[] | null;
  sparkDir: 'up' | 'down' | 'flat' | null;
};

/** Applies quality evaluation (active config), view filtering, criteria-strip, and
 *  sparklines merge to an already row-source-filtered set of DashboardRows. */
export async function enrichRows(
  rows: DashboardRow[],
  view: 'earlystage' | 'postdump' | 'all',
): Promise<EnrichedRow[]> {
  const qcfg = (await getActiveConfig()).quality ?? DEFAULT_QUALITY_CONFIG;
  const withQuality = rows.map((r) => ({
    ...r,
    quality: evaluateQuality({
      liquidityUsd: r.liquidityUsd, volume24h: r.volume24h, txns24h: r.txns24h,
      latest: r.wsLatest, prev: r.wsPrev, birdeyeHolders: r.birdeyeHolders,
      // Same-source numerator/denominator: both from the birdeye token_overview lateral.
      // sn.buys_24h (DexScreener) is a different provider's count and produced wildly
      // wrong ratios when mixed with birdeye's vBuy24hUSD (C2) -- do NOT fall back to it.
      vBuy24hUsd: r.vBuy24hUsd, buys24h: r.beBuys24h,
    }, qcfg),
  }));
  // I2: the postdump filter is now an allowlist (pass|unchecked), not a fail-exclusion --
  // redundant against `postDumpDashboardRows`'s own WHERE clause when the row source is
  // that query, but still meaningful when rows came from `accumDashboardRows` (accum mode
  // takes priority over view=postdump for row source; this filter still applies on top).
  // Amendment (2026-08-06): zone-watch rows (in-band, missing only bottoming structure)
  // also pass this allowlist -- they surface greyed rather than hide.
  const viewed = view === 'earlystage' ? withQuality.filter((r) => r.quality.verdict !== 'fail')
    : view === 'postdump' ? withQuality.filter((r) => r.postDumpStatus === 'pass' || r.postDumpStatus === 'unchecked' || r.postDumpZoneWatch === true)
    : withQuality;

  const sparkMap = await sparklines(viewed.map((r) => r.ca));
  return viewed.map((r) => {
    const spark = sparkMap.get(r.ca) ?? null;
    const sparkDir = !spark || spark.length < 2 ? null
      : spark[spark.length - 1]! > spark[0]! ? 'up'
      : spark[spark.length - 1]! < spark[0]! ? 'down' : 'flat';
    // M9: the dashboard only ever reads verdict/redFlags/avgBuyUsd (QualityBadge,
    // DashboardTable's AvgBuy column) -- `criteria` is a full per-key breakdown (10
    // entries with detail strings) only used on the token detail page, which fetches
    // its own row server-side and doesn't go through this route. Omitting it here saves
    // ~140KB/poll in All view.
    const { criteria: _criteria, ...quality } = r.quality;
    return { ...r, quality, spark, sparkDir };
  });
}
