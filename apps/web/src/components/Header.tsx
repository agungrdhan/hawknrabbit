'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';

export default function Header() {
  const pathname = usePathname();
  const [unread, setUnread] = useState(0);

  useEffect(() => {
    if (pathname === '/login') return;
    let alive = true;
    async function load() {
      try {
        const res = await fetch('/api/alerts?limit=1', { cache: 'no-store' });
        if (!alive || !res.ok) return;
        const data = (await res.json()) as { unread: number };
        if (alive) setUnread(data.unread);
      } catch {
        // best-effort — badge just skips this refresh cycle on failure
      }
    }
    void load();
    const id = setInterval(() => void load(), 30_000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [pathname]);

  if (pathname === '/login') return null;
  return (
    <header className="flex items-center justify-between border-b border-neutral-800 px-4 py-2">
      <nav className="flex items-center gap-4 text-sm">
        <span className="font-semibold text-neutral-200">Scanner</span>
        <Link href="/" className={pathname === '/' ? 'text-neutral-200' : 'text-neutral-500 hover:text-neutral-300'}>
          Dashboard
        </Link>
        <Link href="/wallets" className={pathname === '/wallets' ? 'text-neutral-200' : 'text-neutral-500 hover:text-neutral-300'}>
          Wallets
        </Link>
        <Link href="/watchlist" className={pathname === '/watchlist' ? 'text-neutral-200' : 'text-neutral-500 hover:text-neutral-300'}>
          Watchlist
        </Link>
        <Link
          href="/alerts"
          className={`flex items-center gap-1.5 ${pathname === '/alerts' ? 'text-neutral-200' : 'text-neutral-500 hover:text-neutral-300'}`}
        >
          Alerts
          {unread > 0 && (
            <span className="rounded-full bg-amber-500 px-1.5 text-[10px] leading-4 text-neutral-950">
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </Link>
      </nav>
      <form action="/api/auth/logout" method="post">
        <button className="text-xs text-neutral-500 hover:text-neutral-300">Sign out</button>
      </form>
    </header>
  );
}
