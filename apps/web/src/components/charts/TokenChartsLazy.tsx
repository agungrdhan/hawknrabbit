'use client';
import dynamic from 'next/dynamic';

const TokenCharts = dynamic(() => import('./TokenCharts'), {
  ssr: false,
  loading: () => <div className="h-64 animate-pulse rounded bg-neutral-900" />,
});

export default function TokenChartsLazy(props: { ca: string; accumStatus: string | null }) {
  return <TokenCharts {...props} />;
}
