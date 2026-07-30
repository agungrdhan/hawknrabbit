import { NextResponse, type NextRequest } from 'next/server';
import { verifySession, SESSION_COOKIE } from './src/lib/session';

export async function middleware(req: NextRequest) {
  const secret = process.env.SESSION_SECRET ?? '';
  const token = req.cookies.get(SESSION_COOKIE)?.value;
  const ok = await verifySession(token, secret);
  const { pathname } = req.nextUrl;
  const isPublic = pathname === '/login' || pathname === '/api/auth/login';
  if (ok || isPublic) return NextResponse.next();
  if (pathname.startsWith('/api/')) return new NextResponse('Unauthorized', { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = '/login';
  return NextResponse.redirect(url);
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
