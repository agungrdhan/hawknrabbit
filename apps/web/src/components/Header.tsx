'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

export default function Header() {
  const pathname = usePathname();
  if (pathname === '/login') return null;
  return (
    <header className="flex items-center justify-between border-b border-neutral-800 px-4 py-2">
      <nav className="flex items-center gap-4 text-sm">
        <span className="font-semibold text-neutral-200">Scanner</span>
        <Link href="/" className={pathname === '/' ? 'text-neutral-200' : 'text-neutral-500 hover:text-neutral-300'}>
          Dashboard
        </Link>
      </nav>
      <form action="/api/auth/logout" method="post">
        <button className="text-xs text-neutral-500 hover:text-neutral-300">Sign out</button>
      </form>
    </header>
  );
}
