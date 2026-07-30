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
