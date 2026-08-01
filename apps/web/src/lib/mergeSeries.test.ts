import { describe, it, expect } from 'vitest';
import { mergeSeries } from './mergeSeries';

describe('mergeSeries', () => {
  it('merges sparse series by timestamp, sorted ascending, nulls absent not fabricated', () => {
    const rows = mergeSeries({
      price: [[100, 1], [300, 3]],
      holders: [[200, 50]],
    });
    expect(rows).toEqual([
      { ts: 100, price: 1 },
      { ts: 200, holders: 50 },
      { ts: 300, price: 3 },
    ]);
  });
  it('empty input -> empty output', () => {
    expect(mergeSeries({ price: [], holders: [] })).toEqual([]);
  });
});
