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
    expect(athPill(1_000_000, 100_000).tone).toBe('zone'); // exactly 90%
    expect(athPill(1_000_000, 50_000).tone).toBe('zone');  // exactly 95%
    expect(athPill(1_000_000, 100_000).label).toBe('↓90%');
  });
  it('outside band -> down (red)', () => {
    expect(athPill(1_000_000, 200_000).tone).toBe('down'); // 80%
    expect(athPill(1_000_000, 40_000).tone).toBe('down');  // 96%
  });
});
