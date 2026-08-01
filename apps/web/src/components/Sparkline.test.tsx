import { describe, it, expect } from 'vitest';
import { sparkPath } from './Sparkline';

describe('sparkPath', () => {
  it('maps first point to x=0 and last to x=w; higher value = lower y', () => {
    const d = sparkPath([1, 3, 2], 64, 20);
    expect(d.startsWith('M0,')).toBe(true);
    expect(d).toContain('64,');
    const ys = d.match(/[\d.]+,([\d.]+)/g)!.map((m) => Number(m.split(',')[1]));
    expect(ys[1]).toBeLessThan(ys[0]); // 3 sits above 1
  });
  it('single point and flat series render a horizontal midline, no NaN', () => {
    expect(sparkPath([2], 64, 20)).not.toContain('NaN');
    expect(sparkPath([2, 2, 2], 64, 20)).not.toContain('NaN');
  });
});
