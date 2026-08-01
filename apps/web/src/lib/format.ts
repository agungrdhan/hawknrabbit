export function usd(n: number | null): string {
  if (n == null) return '—';
  if (n >= 1_000_000) return `$${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `$${(n / 1_000).toFixed(1)}K`;
  return `$${n.toFixed(2)}`;
}
export function ageLabel(base: string | null, firstSeen: string): string {
  const b = new Date(base ?? firstSeen).getTime();
  const h = (Date.now() - b) / 3_600_000;
  if (h < 1) return `${Math.round(h * 60)}m`;
  if (h < 48) return `${h.toFixed(1)}h`;
  return `${(h / 24).toFixed(1)}d`;
}
export function freshness(ts: string | null): { label: string; stale: boolean } {
  if (!ts) return { label: 'no data', stale: true };
  const s = (Date.now() - new Date(ts).getTime()) / 1000;
  const label = s < 90 ? `${Math.round(s)}s ago` : `${Math.round(s / 60)}m ago`;
  return { label, stale: s > 600 }; // stale = no fresh score/snapshot in >10min (scores refresh every 2min when the pipeline is healthy)
}
/** vol/mcap ratio: '—' only when either side is UNKNOWN; a real 0 renders as '0.00'. */
export function volMc(volume24h: number | null, mcap: number | null): string {
  if (volume24h == null || mcap == null || mcap <= 0) return '—';
  return (volume24h / mcap).toFixed(2);
}
/** Shortens a contract address to `first4…last4`; short strings pass through unchanged. */
export function shortCa(ca: string): string {
  if (ca.length <= 10) return ca;
  return `${ca.slice(0, 4)}…${ca.slice(-4)}`;
}
/** Compact number formatting for counts (e.g. txns24h): '—' for null, 1.2K/3.4M above 1000. */
export function compactNum(n: number | null): string {
  if (n == null) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return `${n}`;
}
