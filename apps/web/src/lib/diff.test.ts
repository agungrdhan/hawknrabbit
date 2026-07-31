import { describe, it, expect } from 'vitest';
import { diffRows, type DiffableRow } from './diff.js';

const row = (ca: string, conviction: number | null, mcap = 1000): DiffableRow =>
  ({ ca, conviction, mcap, liquidityUsd: 100, volume24h: 10 });
const NOW = 1_700_000_000_000;

describe('diffRows', () => {
  it('returns an empty map on first load (prev null)', () => {
    expect(diffRows(null, [row('A', 50)], NOW).size).toBe(0);
  });

  it('flags a token absent from prev as new', () => {
    const d = diffRows([row('A', 50)], [row('A', 50), row('B', 40)], NOW);
    expect(d.get('B')?.isNew).toBe(true);
    expect(d.has('A')).toBe(false); // unchanged -> absent
  });

  it('records conviction delta and changedAt', () => {
    const d = diffRows([row('A', 50)], [row('A', 62)], NOW);
    expect(d.get('A')?.convictionDelta).toBe(12);
    expect(d.get('A')?.changedAt).toBe(NOW);
  });

  it('rankDelta is positive when a token moves up the list', () => {
    const prev = [row('A', 90), row('B', 80), row('C', 70)];
    const next = [row('C', 95), row('A', 90), row('B', 80)];
    expect(diffRows(prev, next, NOW).get('C')?.rankDelta).toBe(2); // index 2 -> 0
  });

  it('null-valued fields never produce a delta', () => {
    const d = diffRows([row('A', null)], [row('A', 55)], NOW);
    expect(d.get('A')?.convictionDelta).toBeNull();
  });

  it('numeric field changes (mcap) are captured', () => {
    const d = diffRows([row('A', 50, 1000)], [row('A', 50, 1500)], NOW);
    expect(d.get('A')?.mcapDelta).toBe(500);
  });

  it('value->null transition marks the row changed with a null delta', () => {
    const d = diffRows([row('A', 55)], [row('A', null)], NOW);
    expect(d.has('A')).toBe(true);
    expect(d.get('A')?.convictionDelta).toBeNull();
  });

  it('rows with both-null fields and no other change stay absent', () => {
    const d = diffRows([row('A', null)], [row('A', null)], NOW);
    expect(d.has('A')).toBe(false);
  });

  it('fully identical non-null rows stay absent', () => {
    const d = diffRows([row('A', 50, 1000)], [row('A', 50, 1000)], NOW);
    expect(d.has('A')).toBe(false);
  });
});
