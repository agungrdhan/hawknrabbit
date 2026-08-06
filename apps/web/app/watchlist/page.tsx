import WatchlistTable from '@/components/WatchlistTable';

export const dynamic = 'force-dynamic';

export default function WatchlistPage() {
  return (
    <main className="p-4 pb-8">
      <div className="space-y-5">
        <h1 className="text-sm text-neutral-300">Watchlist</h1>
        <WatchlistTable />
      </div>
    </main>
  );
}
