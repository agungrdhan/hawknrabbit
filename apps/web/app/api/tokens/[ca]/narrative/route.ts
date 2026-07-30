import { NextResponse } from 'next/server';
import { updateNarrative } from '@scanner/core';

export const runtime = 'nodejs';

export async function POST(req: Request, { params }: { params: Promise<{ ca: string }> }) {
  const { ca } = await params;
  const body = (await req.json()) as { note?: string | null; score?: number | null; watchlist?: boolean };
  await updateNarrative(ca, body);
  return NextResponse.json({ ok: true });
}
