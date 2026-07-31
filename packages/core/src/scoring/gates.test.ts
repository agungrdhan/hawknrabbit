import { describe, it, expect } from 'vitest';
import { evaluateGates, DEFAULT_GATE_CONFIG } from './gates.js';
import type { TokenSecurity } from '../types/domain.js';

const base: TokenSecurity = {
  ca: 'X',
  mintAuthorityRevoked: true,
  freezeAuthorityRevoked: true,
  top10HolderPct: 10,
  lpBurnedOrLocked: true,
  honeypot: false,
  fetchedAt: new Date('2026-07-30T00:00:00Z'),
};

describe('evaluateGates', () => {
  it('passes when every gate is favorable', () => {
    const r = evaluateGates(base, DEFAULT_GATE_CONFIG);
    expect(r.passed).toBe(true);
    expect(r.complete).toBe(true);
    expect(r.failReasons).toEqual([]);
    expect(r.gates.mint).toBe('pass');
  });

  it('fails when mint authority is not revoked', () => {
    const r = evaluateGates({ ...base, mintAuthorityRevoked: false }, DEFAULT_GATE_CONFIG);
    expect(r.passed).toBe(false);
    expect(r.gates.mint).toBe('fail');
    expect(r.failReasons).toContain('mint authority not revoked');
  });

  it('fails when freeze authority is not revoked', () => {
    const r = evaluateGates({ ...base, freezeAuthorityRevoked: false }, DEFAULT_GATE_CONFIG);
    expect(r.gates.freeze).toBe('fail');
    expect(r.failReasons).toContain('freeze authority not revoked');
  });

  it('fails when honeypot is detected', () => {
    const r = evaluateGates({ ...base, honeypot: true }, DEFAULT_GATE_CONFIG);
    expect(r.gates.honeypot).toBe('fail');
    expect(r.failReasons).toContain('honeypot behavior detected');
  });

  it('fails when top-10 concentration exceeds the configured threshold', () => {
    const r = evaluateGates({ ...base, top10HolderPct: 40 }, DEFAULT_GATE_CONFIG);
    expect(r.gates.supplyConcentration).toBe('fail');
    expect(r.failReasons.some((x) => x.includes('40'))).toBe(true);
  });

  it('passes concentration exactly at the threshold boundary', () => {
    const r = evaluateGates({ ...base, top10HolderPct: 25 }, DEFAULT_GATE_CONFIG);
    expect(r.gates.supplyConcentration).toBe('pass');
  });

  it('marks unknown (not fail) when a field is null, and reports incomplete', () => {
    const r = evaluateGates({ ...base, lpBurnedOrLocked: null }, DEFAULT_GATE_CONFIG);
    expect(r.gates.lp).toBe('unknown');
    expect(r.complete).toBe(false);
    expect(r.passed).toBe(false); // passed requires ALL gates === 'pass'
  });

  it('respects a custom threshold from config', () => {
    const r = evaluateGates({ ...base, top10HolderPct: 18 }, { maxTop10HolderPct: 15 });
    expect(r.gates.supplyConcentration).toBe('fail');
  });

  it('marks concentration unknown (not pass) for a negative pct', () => {
    const r = evaluateGates({ ...base, top10HolderPct: -5 }, DEFAULT_GATE_CONFIG);
    expect(r.gates.supplyConcentration).toBe('unknown');
    expect(r.complete).toBe(false);
    expect(r.passed).toBe(false);
  });

  it('marks concentration unknown for NaN pct', () => {
    const r = evaluateGates({ ...base, top10HolderPct: NaN }, DEFAULT_GATE_CONFIG);
    expect(r.gates.supplyConcentration).toBe('unknown');
  });

  it('marks concentration unknown for a pct above 100', () => {
    const r = evaluateGates({ ...base, top10HolderPct: 150 }, DEFAULT_GATE_CONFIG);
    expect(r.gates.supplyConcentration).toBe('unknown');
  });
});
