const GATE_LABELS: Record<string, string> = {
  lp: 'LP locked/burned', mint: 'Mint authority revoked', freeze: 'Freeze authority revoked',
  honeypot: 'No honeypot', supplyConcentration: 'Top-10 concentration',
};
const COLOR: Record<string, string> = { pass: 'text-emerald-400', fail: 'text-red-400', unknown: 'text-neutral-500' };

export default function GateChecklist({ gates, top10 }: { gates: Record<string, string> | null; top10: number | null }) {
  if (!gates) return <p className="text-xs text-neutral-500">No safety check yet.</p>;
  return (
    <ul className="text-xs space-y-1">
      {Object.entries(gates).map(([k, v]) => (
        <li key={k} className="flex justify-between">
          <span>{GATE_LABELS[k] ?? k}{k === 'supplyConcentration' && top10 != null ? ` (${top10.toFixed(1)}%, ≤25%)` : ''}</span>
          <span className={COLOR[v] ?? ''}>{v}</span>
        </li>
      ))}
    </ul>
  );
}
