import { describe, it, expect } from 'vitest';
import { sinceStarPill } from './SinceStar';

describe('sinceStarPill', () => {
  it('nulls -> none', () => {
    expect(sinceStarPill(null, 2).tone).toBe('none');
    expect(sinceStarPill(2, null).tone).toBe('none');
    expect(sinceStarPill(0, 2).tone).toBe('none'); // zero baseline is not a baseline
  });
  it('gains: 1.5x inclusive emerald; big multiples round', () => {
    expect(sinceStarPill(1, 1.5)).toEqual({ label: '1.5x', tone: 'up' });
    expect(sinceStarPill(1, 7.24)).toEqual({ label: '7.2x', tone: 'up' });
    expect(sinceStarPill(1, 12.4)).toEqual({ label: '12x', tone: 'up' });
  });
  it('flat band neutral; losses red', () => {
    expect(sinceStarPill(1, 1.1)).toEqual({ label: '1.1x', tone: 'flat' });
    expect(sinceStarPill(1, 0.9)).toEqual({ label: '0.9x', tone: 'flat' }); // 0.9 is NOT < 0.9
    expect(sinceStarPill(1, 0.4)).toEqual({ label: '0.4x', tone: 'down' });
  });
});
