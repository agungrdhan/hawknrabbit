import { NextResponse } from 'next/server';
import { dashboardRows, accumDashboardRows, countTokens, sparklines, evaluateQuality, getActiveConfig, DEFAULT_QUALITY_CONFIG } from '@scanner/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const q = url.searchParams;
  const limit = q.get('limit') ? Number(q.get('limit')) : 200;
  const accum = q.get('accum'); // 'watch' | 'accumulation' | 'high_confidence' | null
  const [rows, total] = await Promise.all([
    accum === 'watch' || accum === 'accumulation' || accum === 'high_confidence'
      ? accumDashboardRows(accum)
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

  const view = q.get('view') === 'all' ? 'all' : 'quality'; // absent = quality (always-on default)
  const qcfg = (await getActiveConfig()).quality ?? DEFAULT_QUALITY_CONFIG;
  const withQuality = filtered.map((r) => ({
    ...r,
    quality: evaluateQuality({
      liquidityUsd: r.liquidityUsd, volume24h: r.volume24h, txns24h: r.txns24h,
      latest: r.wsLatest, prev: r.wsPrev, birdeyeHolders: r.birdeyeHolders,
      vBuy24hUsd: r.vBuy24hUsd, buys24h: r.buys24h,
    }, qcfg),
  }));
  const viewed = view === 'quality' ? withQuality.filter((r) => r.quality.verdict !== 'fail') : withQuality;

  const sparkMap = await sparklines(viewed.map((r) => r.ca));
  const withSpark = viewed.map((r) => {
    const spark = sparkMap.get(r.ca) ?? null;
    const sparkDir = !spark || spark.length < 2 ? null
      : spark[spark.length - 1]! > spark[0]! ? 'up'
      : spark[spark.length - 1]! < spark[0]! ? 'down' : 'flat';
    return { ...r, spark, sparkDir };
  });
  return NextResponse.json({ rows: withSpark, total, serverTime: new Date().toISOString() });
}
