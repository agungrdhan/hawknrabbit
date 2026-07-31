import { NextResponse } from 'next/server';
import { getEnv, HeliusAdapter, harvestCandidates } from '@scanner/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  let body: { ca?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return new NextResponse('Invalid JSON', { status: 400 });
  }

  if (typeof body.ca !== 'string') {
    return new NextResponse('ca must be a string', { status: 400 });
  }
  const ca = body.ca.trim();
  if (ca.length < 32 || ca.length > 44) {
    return new NextResponse('ca must be 32-44 characters', { status: 400 });
  }

  const adapter = new HeliusAdapter(getEnv().heliusApiKey);
  if (!adapter.enabled) {
    return new NextResponse('Helius key not configured', { status: 503 });
  }

  const candidates = await harvestCandidates(ca, adapter, 20);
  return NextResponse.json({ candidates });
}
