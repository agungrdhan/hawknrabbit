import { describe, it, expect } from 'vitest';
import {
  evaluateConvergence, evaluateMomentum, evaluateSafetyBreak, formatAlertMessage,
  type AlertConfig, type AlertCandidate,
} from './evaluators.js';

const CFG: AlertConfig = {
  convergenceWallets: 3,
  convergenceWindowH: 6,
  momentumDelta: 20,
  momentumWindowH: 6,
};

const NOW = new Date('2026-07-30T12:00:00Z');

function hoursAgo(h: number): Date {
  return new Date(NOW.getTime() - h * 3_600_000);
}

describe('evaluateConvergence', () => {
  it('fires when 3 distinct wallets buy the same token within the window', () => {
    const buys = [
      { tokenCa: 'CA1', wallet: 'W1', ts: hoursAgo(1) },
      { tokenCa: 'CA1', wallet: 'W2', ts: hoursAgo(2) },
      { tokenCa: 'CA1', wallet: 'W3', ts: hoursAgo(3) },
    ];
    const out = evaluateConvergence(buys, CFG, NOW);
    expect(out).toHaveLength(1);
    expect(out[0]!).toMatchObject({ type: 'convergence', tokenCa: 'CA1' });
    expect((out[0]!.payload.wallets as string[]).sort()).toEqual(['W1', 'W2', 'W3']);
    expect(out[0]!.payload.windowH).toBe(6);
  });

  it('does not fire with only 2 distinct wallets', () => {
    const buys = [
      { tokenCa: 'CA1', wallet: 'W1', ts: hoursAgo(1) },
      { tokenCa: 'CA1', wallet: 'W2', ts: hoursAgo(2) },
    ];
    expect(evaluateConvergence(buys, CFG, NOW)).toHaveLength(0);
  });

  it('does not count the same wallet buying 3 times as 3 distinct wallets', () => {
    const buys = [
      { tokenCa: 'CA1', wallet: 'W1', ts: hoursAgo(1) },
      { tokenCa: 'CA1', wallet: 'W1', ts: hoursAgo(2) },
      { tokenCa: 'CA1', wallet: 'W1', ts: hoursAgo(3) },
    ];
    expect(evaluateConvergence(buys, CFG, NOW)).toHaveLength(0);
  });

  it('excludes buys outside the window', () => {
    const buys = [
      { tokenCa: 'CA1', wallet: 'W1', ts: hoursAgo(1) },
      { tokenCa: 'CA1', wallet: 'W2', ts: hoursAgo(2) },
      { tokenCa: 'CA1', wallet: 'W3', ts: hoursAgo(7) }, // outside 6h window
    ];
    expect(evaluateConvergence(buys, CFG, NOW)).toHaveLength(0);
  });

  it('produces a stable dedup bucket for any "now" within the same window', () => {
    const buys = [
      { tokenCa: 'CA1', wallet: 'W1', ts: hoursAgo(1) },
      { tokenCa: 'CA1', wallet: 'W2', ts: hoursAgo(2) },
      { tokenCa: 'CA1', wallet: 'W3', ts: hoursAgo(3) },
    ];
    const nowA = NOW;
    const nowB = new Date(NOW.getTime() + 5 * 60_000); // 5 minutes later, same 6h bucket
    const outA = evaluateConvergence(buys, CFG, nowA);
    const outB = evaluateConvergence(buys, CFG, nowB);
    expect(outA[0]!.dedupKey).toBe(outB[0]!.dedupKey);
  });

  it('groups independently per token', () => {
    const buys = [
      { tokenCa: 'CA1', wallet: 'W1', ts: hoursAgo(1) },
      { tokenCa: 'CA1', wallet: 'W2', ts: hoursAgo(1) },
      { tokenCa: 'CA1', wallet: 'W3', ts: hoursAgo(1) },
      { tokenCa: 'CA2', wallet: 'W1', ts: hoursAgo(1) },
    ];
    const out = evaluateConvergence(buys, CFG, NOW);
    expect(out.map((c) => c.tokenCa)).toEqual(['CA1']);
  });
});

describe('evaluateMomentum', () => {
  it('fires when momentum >= threshold', () => {
    const out = evaluateMomentum([{ tokenCa: 'CA1', momentum: 20 }], CFG, NOW);
    expect(out).toHaveLength(1);
    expect(out[0]!).toMatchObject({ type: 'momentum', tokenCa: 'CA1' });
    expect(out[0]!.payload).toEqual({ delta: 20, windowH: 6 });
    expect(out[0]!.dedupKey).toMatch(/^momentum:CA1:\d+$/);
  });

  it('does not fire below threshold', () => {
    const out = evaluateMomentum([{ tokenCa: 'CA1', momentum: 19.9 }], CFG, NOW);
    expect(out).toHaveLength(0);
  });
});

describe('evaluateSafetyBreak', () => {
  it('produces one candidate per row, carrying reasons, priority high, dedupKey from failedAt ms', () => {
    const failedAt = new Date('2026-07-30T11:00:00Z');
    const rows = [
      { tokenCa: 'CA1', failedAt, failReasons: ['mint authority not revoked'], prevPassedTs: hoursAgo(2) },
    ];
    const out = evaluateSafetyBreak(rows);
    expect(out).toHaveLength(1);
    expect(out[0]!).toMatchObject({
      type: 'safety_break',
      tokenCa: 'CA1',
      dedupKey: `safety:CA1:${failedAt.getTime()}`,
    });
    expect(out[0]!.payload).toEqual({ reasons: ['mint authority not revoked'], priority: 'high' });
  });

  it('handles multiple rows independently', () => {
    const rows = [
      { tokenCa: 'CA1', failedAt: hoursAgo(1), failReasons: ['honeypot'], prevPassedTs: null },
      { tokenCa: 'CA2', failedAt: hoursAgo(2), failReasons: ['lp not locked'], prevPassedTs: hoursAgo(5) },
    ];
    const out = evaluateSafetyBreak(rows);
    expect(out).toHaveLength(2);
    expect(out[0]!.tokenCa).toBe('CA1');
    expect(out[1]!.tokenCa).toBe('CA2');
  });
});

describe('formatAlertMessage', () => {
  const baseUrl = 'http://localhost:3000';

  it('contains a deep link to the token detail page', () => {
    const a: AlertCandidate = {
      type: 'convergence',
      tokenCa: 'CA1',
      dedupKey: 'convergence:CA1:1',
      payload: { wallets: ['W1', 'W2', 'W3'], windowH: 6 },
    };
    const msg = formatAlertMessage(a, baseUrl);
    expect(msg).toContain(`<a href="${baseUrl}/token/CA1">open</a>`);
    expect(msg).toContain('🐋');
    expect(msg).toContain('<b>Convergence</b>');
  });

  it('formats momentum messages', () => {
    const a: AlertCandidate = {
      type: 'momentum',
      tokenCa: 'CA1',
      dedupKey: 'momentum:CA1:1',
      payload: { delta: 25, windowH: 6 },
    };
    const msg = formatAlertMessage(a, baseUrl);
    expect(msg).toContain('📈');
    expect(msg).toContain('25');
  });

  it('formats safety_break messages and escapes HTML-unsafe characters in payload strings', () => {
    const a: AlertCandidate = {
      type: 'safety_break',
      tokenCa: 'CA1',
      dedupKey: 'safety:CA1:123',
      payload: { reasons: ['<b>rug</b> & run'], priority: 'high' },
    };
    const msg = formatAlertMessage(a, baseUrl);
    expect(msg).toContain('🚨');
    expect(msg).not.toContain('<b>rug</b>');
    expect(msg).toContain('&lt;b&gt;rug&lt;/b&gt; &amp; run');
  });
});
