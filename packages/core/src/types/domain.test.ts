import { describe, it, expect } from 'vitest';
import { ok, err, stale } from './domain.js';

describe('Result helpers', () => {
  it('ok wraps data + timestamp', () => {
    const d = new Date('2026-07-30T00:00:00Z');
    const r = ok(42, d);
    expect(r).toEqual({ status: 'ok', data: 42, fetchedAt: d });
  });
  it('err carries a reason', () => {
    expect(err('boom')).toEqual({ status: 'error', reason: 'boom' });
  });
  it('stale carries a reason', () => {
    expect(stale('quota')).toEqual({ status: 'stale', reason: 'quota' });
  });
});
