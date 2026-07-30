export interface DiffableRow {
  ca: string;
  conviction: number | null;
  mcap: number | null;
  liquidityUsd: number | null;
  volume24h: number | null;
}

export interface RowDelta {
  isNew: boolean;
  rankDelta: number | null;      // positive = moved up the list
  convictionDelta: number | null;
  mcapDelta: number | null;
  liquidityDelta: number | null;
  volumeDelta: number | null;
  changedAt: number;
}

function numDelta(prev: number | null, next: number | null): number | null {
  if (prev == null || next == null) return null;
  const d = next - prev;
  return d === 0 ? null : d;
}

/** Pure diff between two poll snapshots. Rank = array index. */
export function diffRows(
  prev: DiffableRow[] | null,
  next: DiffableRow[],
  now: number,
): Map<string, RowDelta> {
  const out = new Map<string, RowDelta>();
  if (prev === null) return out; // first load: highlight nothing

  const prevByCa = new Map(prev.map((r, i) => [r.ca, { r, rank: i }]));
  next.forEach((n, rank) => {
    const p = prevByCa.get(n.ca);
    if (!p) {
      out.set(n.ca, {
        isNew: true, rankDelta: null, convictionDelta: null,
        mcapDelta: null, liquidityDelta: null, volumeDelta: null, changedAt: now,
      });
      return;
    }
    const delta: RowDelta = {
      isNew: false,
      rankDelta: p.rank - rank === 0 ? null : p.rank - rank,
      convictionDelta: numDelta(p.r.conviction, n.conviction),
      mcapDelta: numDelta(p.r.mcap, n.mcap),
      liquidityDelta: numDelta(p.r.liquidityUsd, n.liquidityUsd),
      volumeDelta: numDelta(p.r.volume24h, n.volume24h),
      changedAt: now,
    };
    // Check if anything actually changed (including fields where we don't record deltas due to null)
    const changed =
      p.rank !== rank ||
      p.r.conviction !== n.conviction ||
      p.r.mcap !== n.mcap ||
      p.r.liquidityUsd !== n.liquidityUsd ||
      p.r.volume24h !== n.volume24h;
    if (changed) out.set(n.ca, delta);
  });
  return out;
}
