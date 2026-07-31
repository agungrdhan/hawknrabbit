import { NextResponse } from 'next/server';
import { ackAlert } from '@scanner/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: rawId } = await params;
  const id = Number(rawId);
  if (!Number.isInteger(id) || id <= 0) {
    return new NextResponse('id must be a positive integer', { status: 400 });
  }
  await ackAlert(id);
  return NextResponse.json({ ok: true });
}
