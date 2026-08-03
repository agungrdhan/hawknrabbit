// ---------------------------------------------------------------------------
// Shared price-structure math -- moved verbatim from accumulation.ts (M4 Task 2)
// so both the accumulation detector and the post-dump entity check can share
// the same higher-lows/lower-lows semantics without duplicating logic.
// ---------------------------------------------------------------------------

/** Local minima: interior points <= both neighbors, in series order. */
export function localMinima(prices: number[]): number[] {
  const minima: number[] = [];
  for (let i = 1; i < prices.length - 1; i++) {
    if (prices[i]! <= prices[i - 1]! && prices[i]! <= prices[i + 1]!) minima.push(prices[i]!);
  }
  return minima;
}

/** True when the series' local minima form a strictly increasing sequence (needs >= 2 minima
 *  to judge a trend at all -- fewer is treated as "no structure", not a guess either way). */
export function hasHigherLows(prices: number[]): boolean {
  const minima = localMinima(prices);
  if (minima.length < 2) return false;
  for (let i = 1; i < minima.length; i++) if (minima[i]! <= minima[i - 1]!) return false;
  return true;
}

/** True when the series' local minima form a strictly decreasing sequence. Used both to veto
 *  the price condition's "no aggressive lower-lows" clause and as a red-flag input. */
export function hasLowerLows(prices: number[]): boolean {
  const minima = localMinima(prices);
  if (minima.length < 2) return false;
  for (let i = 1; i < minima.length; i++) if (minima[i]! >= minima[i - 1]!) return false;
  return true;
}

/** Rolling mean; index i is null until `window` points are available (i >= window - 1). */
export function movingAverage(values: number[], window: number): (number | null)[] {
  const out: (number | null)[] = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i]!;
    if (i >= window) sum -= values[i - window]!;
    if (i >= window - 1) out[i] = sum / window;
  }
  return out;
}

/** Over the last `windowN` closes: % strictly above BOTH MAs. Closes whose MAs are
 *  undefined (not enough history) are excluded; zero evaluable closes -> null. */
export function maStructureShare(
  hourlyCloses: number[], windowN: number, shortW: number, longW: number,
): number | null {
  const maS = movingAverage(hourlyCloses, shortW);
  const maL = movingAverage(hourlyCloses, longW);
  const start = Math.max(0, hourlyCloses.length - windowN);
  let evaluable = 0, above = 0;
  for (let i = start; i < hourlyCloses.length; i++) {
    if (maS[i] == null || maL[i] == null) continue;
    evaluable++;
    if (hourlyCloses[i]! > maS[i]! && hourlyCloses[i]! > maL[i]!) above++;
  }
  return evaluable === 0 ? null : (above / evaluable) * 100;
}
