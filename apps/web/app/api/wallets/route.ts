import { NextResponse } from 'next/server';
import { listWallets, upsertWallet } from '@scanner/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const wallets = await listWallets();
  return NextResponse.json({ wallets });
}

export async function POST(req: Request) {
  let body: { address?: unknown; label?: unknown; tags?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return new NextResponse('Invalid JSON', { status: 400 });
  }

  if (typeof body.address !== 'string') {
    return new NextResponse('address must be a string', { status: 400 });
  }
  const address = body.address.trim();
  if (address.length < 32 || address.length > 44) {
    return new NextResponse('address must be 32-44 characters', { status: 400 });
  }

  let label = '';
  if (body.label !== undefined) {
    if (typeof body.label !== 'string' || body.label.length > 64) {
      return new NextResponse('label must be a string of at most 64 characters', { status: 400 });
    }
    label = body.label;
  }

  let tags: string[] = [];
  if (body.tags !== undefined) {
    if (
      !Array.isArray(body.tags) ||
      body.tags.length > 10 ||
      !body.tags.every((t) => typeof t === 'string' && t.length <= 24)
    ) {
      return new NextResponse('tags must be an array of at most 10 strings, each at most 24 characters', {
        status: 400,
      });
    }
    tags = body.tags as string[];
  }

  await upsertWallet({ address, label, source: 'manual', tags });
  return NextResponse.json({ ok: true });
}
