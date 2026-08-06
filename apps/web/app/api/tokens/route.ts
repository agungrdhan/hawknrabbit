import { NextResponse } from 'next/server';
import {
  dashboardRows, accumDashboardRows, postDumpDashboardRows, countTokens,
} from '@scanner/core';
import { enrichRows } from '@/lib/enrichRows';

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

  const enriched = await enrichRows(filtered, view);
  return NextResponse.json({ rows: enriched, total, serverTime: new Date().toISOString() });
}
