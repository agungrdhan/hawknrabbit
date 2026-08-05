import { describe, it, expect } from 'vitest';
import { buildQuery, DEFAULT_FILTERS } from './filters.js';

describe('buildQuery', () => {
  it('defaults produce only the limit param', () => {
    expect(buildQuery(DEFAULT_FILTERS)).toBe('limit=200');
  });
  it('encodes non-default safety, minScore, minLiq, maxAgeHours', () => {
    const qs = buildQuery({ safety: 'failed', minScore: 40, minLiq: 10_000, maxAgeHours: 72, mcapBand: 'any', accumMin: 'any', view: 'earlystage' });
    expect(qs).toContain('safety=failed');
    expect(qs).toContain('minScore=40');
    expect(qs).toContain('minLiq=10000');
    expect(qs).toContain('maxAgeHours=72');
  });
  it('maps mcap bands to min/max params', () => {
    expect(buildQuery({ ...DEFAULT_FILTERS, mcapBand: 'lt100k' })).toContain('mcapMax=100000');
    const mid = buildQuery({ ...DEFAULT_FILTERS, mcapBand: '100k-1m' });
    expect(mid).toContain('mcapMin=100000');
    expect(mid).toContain('mcapMax=1000000');
    expect(buildQuery({ ...DEFAULT_FILTERS, mcapBand: 'gt10m' })).toContain('mcapMin=10000000');
  });
  it('respects a custom limit', () => {
    expect(buildQuery(DEFAULT_FILTERS, 500)).toContain('limit=500');
  });
  it('view=postdump/all emitted only when selected; earlystage default omitted', () => {
    expect(buildQuery({ ...DEFAULT_FILTERS, view: 'postdump' })).toContain('view=postdump');
    expect(buildQuery({ ...DEFAULT_FILTERS, view: 'all' })).toContain('view=all');
    expect(buildQuery(DEFAULT_FILTERS)).not.toContain('view=');
  });
});
