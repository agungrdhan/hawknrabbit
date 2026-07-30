import { describe, it, expect } from 'vitest';
import { computeNextRun, dueNow } from './orchestrator.js';

describe('scheduling helpers', () => {
  it('computeNextRun adds interval to now', () => {
    const now = new Date('2026-07-30T00:00:00Z');
    expect(computeNextRun(null, 90_000, now).getTime()).toBe(now.getTime() + 90_000);
  });

  it('dueNow is true when nextRun is null', () => {
    expect(dueNow(null, new Date())).toBe(true);
  });

  it('dueNow is true when now >= nextRun', () => {
    const t = new Date('2026-07-30T00:00:00Z');
    expect(dueNow(t, t)).toBe(true);
    expect(dueNow(t, new Date(t.getTime() + 1))).toBe(true);
  });

  it('dueNow is false before nextRun', () => {
    const t = new Date('2026-07-30T00:00:10Z');
    expect(dueNow(t, new Date('2026-07-30T00:00:00Z'))).toBe(false);
  });
});
