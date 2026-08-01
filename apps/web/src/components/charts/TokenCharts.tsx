'use client';
import { useState } from 'react';
import {
  ResponsiveContainer, ComposedChart, Line, Area, XAxis, YAxis, Tooltip, Legend, Bar,
} from 'recharts';
import AccumPill from '../AccumPill';
import { useSeries, type Hours, type TokenSeries } from './useSeries';
import { mergeSeries } from '../../lib/mergeSeries';

const HOURS: { v: Hours; label: string }[] = [
  { v: 24, label: '24h' }, { v: 168, label: '7d' }, { v: 336, label: '14d' },
];

const C = {
  price: '#34d399',    // emerald-400
  holders: '#fbbf24',  // amber-400
  inflow: '#818cf8',   // indigo-400
  grid: '#262626', text: '#737373', tip: '#171717',
};

function fmtTime(t: number, hours: Hours): string {
  const d = new Date(t);
  return hours === 24
    ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function ChartShell(props: { title: string; height: number; children: React.ReactNode; empty?: boolean; note?: string }) {
  return (
    <div className="rounded border border-neutral-800 p-3">
      <div className="mb-1 flex items-center gap-2 text-[11px] uppercase text-neutral-500">
        {props.title}
        {props.note && <span className="normal-case text-neutral-600">{props.note}</span>}
      </div>
      {props.empty
        ? <div className="grid h-24 place-items-center text-xs text-neutral-600">no data yet</div>
        : <div style={{ height: props.height }}>{props.children}</div>}
    </div>
  );
}

export default function TokenCharts(props: { ca: string; accumStatus: string | null }) {
  const [hours, setHours] = useState<Hours>(24);
  const { data, error, loading, retry } = useSeries(props.ca, hours);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 text-xs text-neutral-500">
          <span className="uppercase">History</span>
          <AccumPill status={props.accumStatus} />
          <span className="text-neutral-600">divergence = holders/inflow up while price flat</span>
        </div>
        <div className="flex gap-1">
          {HOURS.map((h) => (
            <button key={h.v} onClick={() => setHours(h.v)}
              className={`rounded border px-2 py-0.5 text-xs ${hours === h.v
                ? 'border-emerald-700 text-emerald-400' : 'border-neutral-700 text-neutral-500 hover:text-neutral-300'}`}>
              {h.label}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded border border-red-900 bg-red-950/60 px-3 py-1.5 text-xs text-red-300">
          <span>{error}</span>
          <button onClick={retry}
            className="rounded border border-red-800 px-1.5 py-0.5 text-red-300 hover:border-red-600 hover:text-red-100">
            retry
          </button>
        </div>
      )}
      {loading && !data && <div className="h-64 animate-pulse rounded bg-neutral-900" />}
      {data && (
        <div className={`space-y-3 transition-opacity ${loading ? 'opacity-60' : 'opacity-100'}`}>
          <HeroChart data={data} hours={hours} />
          <ScoreChart data={data} hours={hours} />
          <LiqVolChart data={data} hours={hours} />
        </div>
      )}
    </div>
  );
}

function HeroChart({ data, hours }: { data: TokenSeries; hours: Hours }) {
  const rows = mergeSeries({ price: data.price, holders: data.holders, inflow: data.smartInflow });
  const empty = data.price.length === 0 && data.holders.length === 0 && data.smartInflow.length === 0;
  return (
    <ChartShell title="Divergence — price vs holders vs smart-money inflow" height={260} empty={empty}>
      <ResponsiveContainer>
        <ComposedChart data={rows} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
          <XAxis dataKey="ts" type="number" domain={['dataMin', 'dataMax']} scale="time"
            tickFormatter={(t) => fmtTime(t, hours)} stroke={C.text} fontSize={10} />
          <YAxis yAxisId="price" orientation="left" stroke={C.price} fontSize={10} width={52}
            domain={['auto', 'auto']}
            tickFormatter={(v) => v >= 0.01 ? v.toFixed(2) : v.toExponential(0)} />
          <YAxis yAxisId="holders" orientation="right" stroke={C.holders} fontSize={10} width={40}
            domain={['auto', 'auto']} />
          <YAxis yAxisId="inflow" orientation="right" hide />
          <Tooltip
            contentStyle={{ background: C.tip, border: '1px solid #333', fontSize: 11 }}
            labelFormatter={(t) => new Date(t as number).toLocaleString()}
          />
          <Legend wrapperStyle={{ fontSize: 11 }} formatter={(value, entry) => {
            const emptyByKey: Record<string, boolean> = {
              price: data.price.length === 0,
              holders: data.holders.length === 0,
              inflow: data.smartInflow.length === 0,
            };
            const key = typeof entry.dataKey === 'string' ? entry.dataKey : undefined;
            const isEmpty = key ? emptyByKey[key] === true : false;
            return isEmpty
              ? <span className="text-neutral-600">{value} — no data yet</span>
              : <span>{value}</span>;
          }} />
          <Line yAxisId="price" dataKey="price" name="price $" stroke={C.price} dot={false} connectNulls strokeWidth={1.5} />
          <Line yAxisId="holders" dataKey="holders" name="holders" stroke={C.holders} dot={false} connectNulls strokeWidth={1.5} />
          <Area yAxisId="inflow" dataKey="inflow" name="smart inflow (SOL)" stroke={C.inflow}
            fill={C.inflow} fillOpacity={0.12} dot={false} connectNulls />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartShell>
  );
}

function ScoreChart({ data, hours }: { data: TokenSeries; hours: Hours }) {
  const rows = mergeSeries({ conviction: data.conviction });
  return (
    <ChartShell title="Conviction history" height={140} empty={data.conviction.length === 0}>
      <ResponsiveContainer>
        <ComposedChart data={rows} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
          <XAxis dataKey="ts" type="number" domain={['dataMin', 'dataMax']} scale="time"
            tickFormatter={(t) => fmtTime(t, hours)} stroke={C.text} fontSize={10} />
          <YAxis domain={[0, 100]} stroke={C.text} fontSize={10} width={30} />
          <Tooltip contentStyle={{ background: C.tip, border: '1px solid #333', fontSize: 11 }}
            labelFormatter={(t) => new Date(t as number).toLocaleString()} />
          <Line dataKey="conviction" name="conviction" stroke={C.price} dot={false} connectNulls strokeWidth={1.5} />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartShell>
  );
}

function LiqVolChart({ data, hours }: { data: TokenSeries; hours: Hours }) {
  const rows = mergeSeries({ liquidity: data.liquidity, volume: data.volume });
  const empty = data.liquidity.length === 0 && data.volume.length === 0;
  return (
    <ChartShell title="Liquidity + volume" height={140} empty={empty} note="volume is DEX Screener 24h rolling">
      <ResponsiveContainer>
        <ComposedChart data={rows} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
          <XAxis dataKey="ts" type="number" domain={['dataMin', 'dataMax']} scale="time"
            tickFormatter={(t) => fmtTime(t, hours)} stroke={C.text} fontSize={10} />
          <YAxis yAxisId="liq" orientation="left" stroke={C.price} fontSize={10} width={52}
            tickFormatter={(v) => `$${Intl.NumberFormat('en', { notation: 'compact' }).format(v as number)}`} />
          <YAxis yAxisId="vol" orientation="right" hide />
          <Tooltip contentStyle={{ background: C.tip, border: '1px solid #333', fontSize: 11 }}
            labelFormatter={(t) => new Date(t as number).toLocaleString()} />
          <Legend wrapperStyle={{ fontSize: 11 }} />
          <Line yAxisId="liq" dataKey="liquidity" name="liquidity $" stroke={C.price} dot={false} connectNulls strokeWidth={1.5} />
          <Bar yAxisId="vol" dataKey="volume" name="vol 24h $" fill={C.inflow} fillOpacity={0.4} />
        </ComposedChart>
      </ResponsiveContainer>
    </ChartShell>
  );
}
