import { describe, it, expect } from 'vitest';
import { localMinima, hasHigherLows, hasLowerLows, movingAverage, maStructureShare } from './priceStructure.js';

describe('moved verbatim (frozen semantics)', () => {
  it('localMinima: interior points <= both neighbors', () => {
    expect(localMinima([3, 1, 2, 0.5, 4])).toEqual([1, 0.5]);
  });
  it('hasHigherLows needs >=2 rising minima; hasLowerLows the inverse', () => {
    expect(hasHigherLows([5, 1, 4, 2, 5])).toBe(true);
    expect(hasHigherLows([5, 2, 4, 1, 5])).toBe(false);
    expect(hasLowerLows([5, 2, 4, 1, 5])).toBe(true);
  });
});

describe('movingAverage', () => {
  it('null until the window fills, then rolling mean', () => {
    expect(movingAverage([1, 2, 3, 4], 3)).toEqual([null, null, 2, 3]);
  });
  it('window longer than series -> all null', () => {
    expect(movingAverage([1, 2], 5)).toEqual([null, null]);
  });
});

describe('maStructureShare', () => {
  it('flat series sits AT the MAs, not above -> 0', () => {
    expect(maStructureShare(Array(10).fill(5), 4, 2, 3)).toBe(0);
  });
  it('rising series: closes above both MAs -> 100', () => {
    const rising = Array.from({ length: 12 }, (_, i) => i + 1);
    expect(maStructureShare(rising, 4, 2, 3)).toBe(100);
  });
  it('mixed: exactly the above-both fraction of evaluable closes', () => {
    // closes [1..7, 3]: last-4 window = [5,6,7,3]; with shortW=2/longW=3 all evaluable;
    // 5,6,7 above both, 3 below -> 75
    expect(maStructureShare([1, 2, 3, 4, 5, 6, 7, 3], 4, 2, 3)).toBe(75);
  });
  it('insufficient history (no evaluable closes) -> null, never a guess', () => {
    expect(maStructureShare([1, 2], 4, 2, 3)).toBeNull();
    expect(maStructureShare([], 4, 2, 3)).toBeNull();
  });
});
