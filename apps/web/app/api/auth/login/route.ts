import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { signSession, SESSION_COOKIE, SESSION_PAYLOAD } from '@/lib/session';
import { appPassword, sessionSecret } from '@/lib/webenv';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  const { password } = (await req.json()) as { password?: string };
  if (!password || password !== appPassword()) {
    return new NextResponse('Unauthorized', { status: 401 });
  }
  const token = await signSession(SESSION_PAYLOAD, sessionSecret());
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', path: '/', secure: true });
  return NextResponse.json({ ok: true });
}
