import { NextResponse } from 'next/server';
import {
  dashboardRows, accumDashboardRows, postDumpDashboardRows, countTokens, sparklines,
  evaluateQuality, getActiveConfig, DEFAULT_QUALITY_CONFIG,
} from '@scanner/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = url.searchParams;
  const limit = q.get('limit') ? Number(q.get('limit')) : 200;
  const accum = q.get('accum'); // 'watch' | 'accumulation' | 'high_confidence' | null
  const isAccumMode = accum === 'watch' || accum === 'accumulation' || accum === 'high_confidence';
  const rawView = q.get('view');
  const view = rawView === 'all' ? 'all' : rawView === 'postdump' ? 'postdump' : 'earlystage'; // absent/'quality'/'earlystage' -> earlystage
  // I2: the Post-Dump tab is its own uncapped candidate list (like accum mode), not a
  // filter over the top-200-by-conviction window -- post-dump candidates are by
  // definition low-conviction and would otherwise be invisible. Accum mode still wins
  // over view=postdump if both are set (accum's row source is the more specific ask).
  const [rows, total] = await Promise.all([
    isAccumMode ? accumDashboardRows(accum as 'watch' | 'accumulation' | 'high_confidence')
      : view === 'postdump' ? postDumpDashboardRows()
      : dashboardRows(Number.isFinite(limit) ? limit : 200),
    countTokens(),
  ]);
  const minLiq = q.get('minLiq') ? Number(q.get('minLiq')) : null;
  const minScore = q.get('minScore') ? Number(q.get('minScore')) : null;
  const maxAgeHours = q.get('maxAgeHours') ? Number(q.get('maxAgeHours')) : null;
  const mcapMin = q.get('mcapMin') ? Number(q.get('mcapMin')) : null;
  const mcapMax = q.get('mcapMax') ? Number(q.get('mcapMax')) : null;
  // safety: 'notfailed' (default) | 'all' | 'passed' | 'failed'
  const safety = q.get('safety') ?? 'notfailed';
  const now = Date.now();

  const filtered = rows.filter((r) => {
    if (minLiq != null && (r.liquidityUsd ?? 0) < minLiq) return false;
    if (minScore != null && (r.conviction ?? -1) < minScore) return false;
    if (mcapMin != null && (r.mcap ?? 0) < mcapMin) return false;
    if (mcapMax != null && (r.mcap ?? Infinity) > mcapMax) return false;
    const isHardFailed = r.hardFail === true || r.failReasons.length > 0;
    if (safety === 'notfailed' && isHardFailed) return false;
    if (safety === 'passed' && r.safetyPassed !== true) return false;
    if (safety === 'failed' && !isHardFailed) return false;
    // 'all' -> no safety filtering
    if (maxAgeHours != null) {
      const base = r.pairCreatedAt ?? r.firstSeenAt;
      const ageH = (now - base.getTime()) / 3_600_000;
      if (ageH > maxAgeHours) return false;
    }
    return true;
  });

  const qcfg = (await getActiveConfig()).quality ?? DEFAULT_QUALITY_CONFIG;
  const withQuality = filtered.map((r) => ({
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
  const viewed = view === 'earlystage' ? withQuality.filter((r) => r.quality.verdict !== 'fail')
    : view === 'postdump' ? withQuality.filter((r) => r.postDumpStatus === 'pass' || r.postDumpStatus === 'unchecked')
    : withQuality;

  const sparkMap = await sparklines(viewed.map((r) => r.ca));
  const withSpark = viewed.map((r) => {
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
  return NextResponse.json({ rows: withSpark, total, serverTime: new Date().toISOString() });
}
