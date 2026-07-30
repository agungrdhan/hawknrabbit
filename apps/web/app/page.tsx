import DashboardTable from '@/components/DashboardTable';

export const dynamic = 'force-dynamic';

export default function Home() {
  return (
    <main className="p-4 pb-8">
      <DashboardTable />
    </main>
  );
}
