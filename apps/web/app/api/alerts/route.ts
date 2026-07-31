import { NextResponse } from 'next/server';
import { listAlerts, unreadAlertCount } from '@scanner/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const raw = url.searchParams.get('limit');
  const parsed = raw ? Number(raw) : 100;
  const limit = Number.isFinite(parsed) ? Math.max(1, Math.min(500, Math.floor(parsed))) : 100;

  const [alerts, unread] = await Promise.all([listAlerts(limit), unreadAlertCount()]);
  return NextResponse.json({ alerts, unread });
}
