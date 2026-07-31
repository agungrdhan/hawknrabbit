import { describe, it, expect } from 'vitest';
import { shortCa, compactNum } from './format.js';

describe('shortCa', () => {
  it('shortens a long CA to first4…last4', () => {
    expect(shortCa('So11111111111111111111111111111111111111112')).toBe('So11…1112');
  });
  it('returns short CAs unchanged (length <= 10)', () => {
    expect(shortCa('abcdefghij')).toBe('abcdefghij'); // exactly 10
    expect(shortCa('abc')).toBe('abc');
    expect(shortCa('')).toBe('');
  });
  it('shortens strings just above the threshold (length 11)', () => {
    expect(shortCa('abcdefghijk')).toBe('abcd…hijk');
  });
});

describe('compactNum', () => {
  it('renders — for null', () => {
    expect(compactNum(null)).toBe('—');
  });
  it('renders plain integers below 1000', () => {
    expect(compactNum(0)).toBe('0');
    expect(compactNum(999)).toBe('999');
  });
  it('renders K-scale with one decimal at/above 1000', () => {
    expect(compactNum(1000)).toBe('1.0K');
    expect(compactNum(1200)).toBe('1.2K');
    expect(compactNum(999_999)).toBe('1000.0K');
  });
  it('renders M-scale with one decimal at/above 1,000,000', () => {
    expect(compactNum(3_400_000)).toBe('3.4M');
    expect(compactNum(1_000_000)).toBe('1.0M');
  });
});
