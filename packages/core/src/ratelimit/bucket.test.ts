import { describe, it, expect } from 'vitest';
import { refill, tryConsume } from './bucket.js';

const cfg = { capacity: 10, refillPerSec: 1 };

describe('token bucket (pure)', () => {
  it('refills over elapsed time, capped at capacity', () => {
    const start = new Date('2026-07-30T00:00:00Z');
    const later = new Date('2026-07-30T00:00:05Z'); // +5s
    const s = refill({ tokens: 2, refilledAt: start }, cfg, later);
    expect(s.tokens).toBe(7); // 2 + 5
    expect(s.refilledAt).toEqual(later);
  });

  it('never exceeds capacity', () => {
    const start = new Date('2026-07-30T00:00:00Z');
    const later = new Date('2026-07-30T00:01:00Z'); // +60s
    const s = refill({ tokens: 8, refilledAt: start }, cfg, later);
    expect(s.tokens).toBe(10);
  });

  it('consumes when tokens are available', () => {
    const now = new Date('2026-07-30T00:00:00Z');
    const r = tryConsume({ tokens: 3, refilledAt: now }, cfg, now, 1);
    expect(r.allowed).toBe(true);
    expect(r.state.tokens).toBe(2);
  });

  it('denies when not enough tokens after refill', () => {
    const now = new Date('2026-07-30T00:00:00Z');
    const r = tryConsume({ tokens: 0, refilledAt: now }, cfg, now, 1);
    expect(r.allowed).toBe(false);
    expect(r.state.tokens).toBe(0);
  });
});
