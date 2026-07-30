import { NextResponse } from 'next/server';
import { tokenDetail } from '@scanner/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(_req: Request, { params }: { params: Promise<{ ca: string }> }) {
  const { ca } = await params;
  const row = await tokenDetail(ca);
  if (!row) return new NextResponse('Not found', { status: 404 });
  return NextResponse.json({ row, serverTime: new Date().toISOString() });
}
