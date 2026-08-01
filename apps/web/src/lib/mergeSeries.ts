import type { SeriesPoint } from '../components/charts/useSeries';

/** Merge sparse series onto one ts-keyed array for a shared Recharts x-axis/tooltip. */
export function mergeSeries(named: Record<string, SeriesPoint[]>): Record<string, number | null>[] {
  const byTs = new Map<number, Record<string, number | null>>();
  for (const [key, pts] of Object.entries(named)) {
    for (const [t, v] of pts) {
      const row = byTs.get(t) ?? { ts: t };
      row[key] = v;
      byTs.set(t, row);
    }
  }
  return [...byTs.values()].sort((a, b) => (a.ts as number) - (b.ts as number));
}
