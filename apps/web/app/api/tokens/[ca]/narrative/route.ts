import { NextResponse } from 'next/server';
import { updateNarrative } from '@scanner/core';

export const runtime = 'nodejs';

export async function POST(req: Request, { params }: { params: Promise<{ ca: string }> }) {
  const { ca } = await params;
  let body: { note?: string | null; score?: number | null; watchlist?: boolean };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return new NextResponse('Invalid JSON', { status: 400 });
  }
  // The narrative score is the stage-2 manual override feeding the scoring
  // engine — validate hard: number in [0,100] or null, nothing else.
  if ('score' in body && body.score !== null) {
    if (typeof body.score !== 'number' || !Number.isFinite(body.score) || body.score < 0 || body.score > 100) {
      return new NextResponse('score must be a number in [0,100] or null', { status: 400 });
    }
  }
  if ('note' in body && body.note !== null && typeof body.note !== 'string') {
    return new NextResponse('note must be a string or null', { status: 400 });
  }
  if ('watchlist' in body && typeof body.watchlist !== 'boolean') {
    return new NextResponse('watchlist must be a boolean', { status: 400 });
  }
  await updateNarrative(ca, body);
  return NextResponse.json({ ok: true });
}
