import { NextResponse } from 'next/server';
import { recentWalletEvents, walletStats } from '@scanner/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address } = await params;
  const [events, stats] = await Promise.all([recentWalletEvents(address, 50), walletStats(address)]);
  return NextResponse.json({ events, stats });
}
