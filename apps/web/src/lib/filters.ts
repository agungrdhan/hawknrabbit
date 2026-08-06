export type McapBand = 'any' | 'lt100k' | '100k-1m' | '1m-10m' | 'gt10m';
export type AccumMin = 'any' | 'watch' | 'accumulation' | 'high_confidence';

export interface Filters {
  safety: 'notfailed' | 'all' | 'passed' | 'failed';
  minScore: number;
  minLiq: number | null;
  maxAgeHours: number | null;
  mcapBand: McapBand;
  accumMin: AccumMin;
  view: 'earlystage' | 'postdump' | 'all';
}

export const DEFAULT_FILTERS: Filters = {
  safety: 'notfailed', minScore: 0, minLiq: null, maxAgeHours: null, mcapBand: 'any', accumMin: 'any', view: 'earlystage',
};

const BANDS: Record<McapBand, { min?: number; max?: number }> = {
  any: {},
  lt100k: { max: 100_000 },
  '100k-1m': { min: 100_000, max: 1_000_000 },
  '1m-10m': { min: 1_000_000, max: 10_000_000 },
  gt10m: { min: 10_000_000 },
};

/**
 * Pure: the patch a tab-bar click applies on top of the view change itself.
 * Post-dump candidates are near-always hard-failed by the generic conviction gates
 * (concentration rises after a dump) -- the tab's own 15 criteria are the safety lens for
 * this tab, not the shared Safety filter. Switching INTO 'postdump' auto-sets Safety to
 * 'all'; switching AWAY resets it to the default 'notfailed'. Only fires on an actual tab
 * change (callers already guard `nextView !== f.view` before calling this) -- a manual
 * Safety change the user makes afterwards, in either state, is left alone.
 * (user-ratified 2026-08-06)
 */
export function viewTabPatch(nextView: Filters['view']): Pick<Filters, 'view' | 'safety'> {
  return { view: nextView, safety: nextView === 'postdump' ? 'all' : 'notfailed' };
}

/** Pure: filters -> /api/tokens querystring. Defaults are omitted. */
export function buildQuery(f: Filters, limit = 200): string {
  const qs = new URLSearchParams();
  if (f.safety !== 'notfailed') qs.set('safety', f.safety);
  if (f.minScore > 0) qs.set('minScore', String(f.minScore));
  if (f.minLiq != null && f.minLiq > 0) qs.set('minLiq', String(f.minLiq));
  if (f.maxAgeHours != null && f.maxAgeHours > 0) qs.set('maxAgeHours', String(f.maxAgeHours));
  const band = BANDS[f.mcapBand];
  if (band.min != null) qs.set('mcapMin', String(band.min));
  if (band.max != null) qs.set('mcapMax', String(band.max));
  if (f.accumMin !== 'any') qs.set('accum', f.accumMin);
  if (f.view !== 'earlystage') qs.set('view', f.view);
  qs.set('limit', String(limit));
  return qs.toString();
}
