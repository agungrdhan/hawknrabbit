import { NextResponse } from 'next/server';
import { listWallets, upsertWallet } from '@scanner/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const wallets = await listWallets();
  return NextResponse.json({ wallets });
}

export async function POST(req: Request) {
  let body: { address?: unknown; label?: unknown; tags?: unknown; source?: unknown };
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

  const upsert: { address: string; label?: string; tags?: string[]; source?: string } = { address };

  if (body.label !== undefined) {
    if (typeof body.label !== 'string' || body.label.length > 64) {
      return new NextResponse('label must be a string of at most 64 characters', { status: 400 });
    }
    upsert.label = body.label;
  }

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
    upsert.tags = body.tags as string[];
  }

  if (body.source !== undefined) {
    if (typeof body.source !== 'string' || (body.source !== 'manual' && body.source !== 'harvest')) {
      return new NextResponse("source must be either 'manual' or 'harvest'", { status: 400 });
    }
    upsert.source = body.source;
  }

  await upsertWallet(upsert);
  return NextResponse.json({ ok: true });
}
