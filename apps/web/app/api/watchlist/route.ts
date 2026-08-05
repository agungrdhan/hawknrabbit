import { NextResponse } from 'next/server';
import { watchlistRows } from '@scanner/core';
import { enrichRows } from '@/lib/enrichRows';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const rows = await watchlistRows();
  // Watchlist view never drops rows -- starring is the strongest user signal there is.
  const enriched = await enrichRows(rows, 'all');
  return NextResponse.json({ rows: enriched, serverTime: new Date().toISOString() });
}
