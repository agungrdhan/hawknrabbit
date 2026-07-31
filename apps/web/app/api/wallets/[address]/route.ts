import { NextResponse } from 'next/server';
import { deleteWallet, setWalletActive, upsertWallet } from '@scanner/core';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function validateAddress(raw: string): { address: string } | { error: string } {
  const address = raw.trim();
  if (address.length < 32 || address.length > 44) {
    return { error: 'address must be 32-44 characters' };
  }
  return { address };
}

export async function PATCH(req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address: rawAddress } = await params;
  const validated = validateAddress(rawAddress);
  if ('error' in validated) {
    return new NextResponse(validated.error, { status: 400 });
  }
  const { address } = validated;

  let body: { label?: unknown; tags?: unknown; active?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return new NextResponse('Invalid JSON', { status: 400 });
  }

  const upsert: { address: string; label?: string; tags?: string[] } = { address };
  let hasUpsertField = false;

  if ('label' in body && body.label !== undefined) {
    if (typeof body.label !== 'string' || body.label.length > 64) {
      return new NextResponse('label must be a string of at most 64 characters', { status: 400 });
    }
    upsert.label = body.label;
    hasUpsertField = true;
  }

  if ('tags' in body && body.tags !== undefined) {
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
    hasUpsertField = true;
  }

  if ('active' in body && body.active !== undefined && typeof body.active !== 'boolean') {
    return new NextResponse('active must be a boolean', { status: 400 });
  }

  if (hasUpsertField) {
    await upsertWallet(upsert);
  }
  if ('active' in body && body.active !== undefined) {
    await setWalletActive(address, body.active as boolean);
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ address: string }> }) {
  const { address: rawAddress } = await params;
  const validated = validateAddress(rawAddress);
  if ('error' in validated) {
    return new NextResponse(validated.error, { status: 400 });
  }
  const { address } = validated;

  await deleteWallet(address);
  return NextResponse.json({ ok: true });
}
