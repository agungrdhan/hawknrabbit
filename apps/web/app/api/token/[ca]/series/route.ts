import { NextResponse } from 'next/server';
import { tokenSeries } from '@scanner/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_HOURS = [24, 168, 336];

export async function GET(req: Request, ctx: { params: Promise<{ ca: string }> }) {
  const { ca } = await ctx.params;
  const raw = new URL(req.url).searchParams.get('hours');
  const hours = raw == null ? 24 : Number(raw);
  if (!ALLOWED_HOURS.includes(hours)) {
    return NextResponse.json({ error: 'hours must be 24, 168, or 336' }, { status: 400 });
  }
  return NextResponse.json(await tokenSeries(ca, hours));
}
