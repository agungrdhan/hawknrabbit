import { NextResponse } from 'next/server';
import { setWatchlist } from '@scanner/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(_req: Request, ctx: { params: Promise<{ ca: string }> }) {
  const { ca } = await ctx.params;
  const matched = await setWatchlist(ca, true);
  if (!matched) return NextResponse.json({ error: 'unknown token' }, { status: 404 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ ca: string }> }) {
  const { ca } = await ctx.params;
  const matched = await setWatchlist(ca, false);
  if (!matched) return NextResponse.json({ error: 'unknown token' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
