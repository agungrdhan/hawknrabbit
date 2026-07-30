import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { signSession, safeEqual, SESSION_COOKIE, SESSION_PAYLOAD } from '@/lib/session';
import { appPassword, sessionSecret } from '@/lib/webenv';

export const runtime = 'nodejs';

export async function POST(req: Request) {
  const { password } = (await req.json()) as { password?: string };
  const ok = !!password && (await safeEqual(password, appPassword(), sessionSecret()));
  if (!ok) {
    return new NextResponse('Unauthorized', { status: 401 });
  }
  const token = await signSession(SESSION_PAYLOAD, sessionSecret());
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', path: '/', secure: process.env.NODE_ENV === 'production' });
  return NextResponse.json({ ok: true });
}
