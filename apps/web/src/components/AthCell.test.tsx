import { describe, it, expect } from 'vitest';
import { athPill } from './AthCell';

describe('athPill', () => {
  it('null inputs -> none', () => {
    expect(athPill(null, 100).tone).toBe('none');
    expect(athPill(1000, null).tone).toBe('none');
  });
  it('within 5% of ATH -> near (≈ATH)', () => {
    expect(athPill(1_000_000, 960_000)).toEqual({ label: '≈ATH', tone: 'near' });
  });
  it('post-dump band inclusive at both edges -> zone', () => {
    expect(athPill(1_000_000, 200_000).tone).toBe('zone'); // exactly 80%
    expect(athPill(1_000_000, 150_000).tone).toBe('zone'); // exactly 85%
    expect(athPill(1_000_000, 200_000).label).toBe('↓80%');
  });
  it('rounds pct to a single shared value before banding and labeling: 79.5% rounds to 80 -> zone, not down', () => {
    const p = athPill(1_000_000, 205_000); // raw pct 79.5
    expect(p.label).toBe('↓80%');
    expect(p.tone).toBe('zone');
  });
  it('outside band -> down (red)', () => {
    expect(athPill(1_000_000, 300_000).tone).toBe('down'); // 70%
    expect(athPill(1_000_000, 100_000).tone).toBe('down'); // 90% -- was the zone edge pre-v6, now DOWN
  });
});
