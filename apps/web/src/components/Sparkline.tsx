import { memo } from 'react';

/** Pure: values -> SVG path in a w×h box, 1px padding; flat/single series = midline. */
export function sparkPath(values: number[], w: number, h: number): string {
  if (values.length === 0) return '';
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const pad = 1;
  const x = (i: number) => values.length === 1 ? 0 : (i / (values.length - 1)) * w;
  const y = (v: number) => span === 0 ? h / 2 : pad + (1 - (v - min) / span) * (h - 2 * pad);
  // Round to 1 decimal but drop a trailing ".0" (e.g. 0 -> "0", 64 -> "64", 21.3 stays "21.3")
  // so integral coordinates render without a decimal point.
  const fmt = (n: number) => String(Math.round(n * 10) / 10);
  return values.map((v, i) => `${i === 0 ? 'M' : 'L'}${fmt(x(i))},${fmt(y(v))}`).join('');
}

const STROKE = { up: '#34d399', down: '#f87171', flat: '#525252' } as const;

export default memo(function Sparkline(props: { values: number[] | null; dir: 'up' | 'down' | 'flat' | null }) {
  if (!props.values || props.values.length < 2) {
    return <span className="text-neutral-700">·</span>;
  }
  return (
    <svg viewBox="0 0 64 20" width={64} height={20} aria-hidden>
      <path d={sparkPath(props.values, 64, 20)} fill="none"
        stroke={STROKE[props.dir ?? 'flat']} strokeWidth={1.2} />
    </svg>
  );
});
