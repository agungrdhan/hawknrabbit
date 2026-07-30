import DashboardTable from '@/components/DashboardTable';

export const dynamic = 'force-dynamic';

export default function Home() {
  return (
    <main className="p-4 pb-8">
      <div className="mb-3 flex items-center justify-between">
        <h1 className="text-sm font-semibold text-neutral-300">Scanner — ranked candidates</h1>
        <form action="/api/auth/logout" method="post">
          <button className="text-xs text-neutral-500 hover:text-neutral-300">Sign out</button>
        </form>
      </div>
      <DashboardTable />
    </main>
  );
}
