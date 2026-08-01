import { describe, it, expect, vi } from 'vitest';
import { runAlertsOnce } from './alerter.js';
import { ok, err, type AlertConfig, type AlertCandidate } from '@scanner/core';

const CFG: AlertConfig = {
  convergenceWallets: 3, convergenceWindowH: 6, momentumDelta: 20, momentumWindowH: 6,
};

const NOW_BUY = new Date();

vi.mock('@scanner/core', async (orig) => {
  const actual = await orig<typeof import('@scanner/core')>();
  return {
    ...actual,
    // Fake gather queries: real evaluators run on top of these.
    recentBuyEvents: vi.fn(async () => [
      { tokenCa: 'CONVERGE_CA', wallet: 'W1', ts: NOW_BUY },
      { tokenCa: 'CONVERGE_CA', wallet: 'W2', ts: NOW_BUY },
      { tokenCa: 'CONVERGE_CA', wallet: 'W3', ts: NOW_BUY },
    ]),
    momentumBreakouts: vi.fn(async () => [{ tokenCa: 'MOMENTUM_CA', momentum: 25 }]),
    watchlistSafetyBreaks: vi.fn(async () => [
      { tokenCa: 'SAFETY_CA', failedAt: NOW_BUY, failReasons: ['honeypot'], prevPassedTs: null },
    ]),
    recentAccumTransitions: vi.fn(async () => [
      { tokenCa: 'ACCUM_CA', status: 'accumulation', prevStatus: 'watch' },
    ]),
    // insertAlerts passthrough by default (each test overrides as needed).
    insertAlerts: vi.fn(async (cands: AlertCandidate[]) => cands),
    telegramEnabled: vi.fn(() => true),
    sendTelegram: vi.fn(async () => ok({ ok: true as const }, new Date())),
  };
});

describe('runAlertsOnce', () => {
  it('gathers all 4 rules via the real evaluators, inserts, and delivers every NEW alert', async () => {
    const { insertAlerts, sendTelegram } = await import('@scanner/core');

    const res = await runAlertsOnce(CFG);

    expect(res).toEqual({ fired: 4, delivered: 4, errors: 0 });
    expect(vi.mocked(insertAlerts)).toHaveBeenCalledTimes(1);
    const passedCandidates = vi.mocked(insertAlerts).mock.calls[0]![0];
    expect(passedCandidates.map((c) => c.type).sort()).toEqual([
      'accumulation', 'convergence', 'momentum', 'safety_break',
    ]);
    expect(vi.mocked(sendTelegram)).toHaveBeenCalledTimes(4);
  });

  it('only sends Telegram messages for candidates insertAlerts reports as genuinely NEW (dedup)', async () => {
    const { insertAlerts, sendTelegram } = await import('@scanner/core');
    vi.mocked(sendTelegram).mockClear();
    // Simulate 2 of the 3 candidates already existing (dedup collision) --
    // insertAlerts returns only the momentum one as new.
    vi.mocked(insertAlerts).mockImplementationOnce(async (cands: AlertCandidate[]) =>
      cands.filter((c) => c.type === 'momentum'),
    );

    const res = await runAlertsOnce(CFG);

    expect(res.fired).toBe(1);
    expect(res.delivered).toBe(1);
    expect(res.errors).toBe(0);
    expect(vi.mocked(sendTelegram)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(sendTelegram).mock.calls[0]![0]).toContain('Momentum');
  });

  it('does not call sendTelegram at all when telegram is disabled, but still fires/inserts', async () => {
    const { telegramEnabled, sendTelegram } = await import('@scanner/core');
    vi.mocked(sendTelegram).mockClear();
    vi.mocked(telegramEnabled).mockReturnValueOnce(false);

    const res = await runAlertsOnce(CFG);

    expect(res.fired).toBe(4);
    expect(res.delivered).toBe(0);
    expect(res.errors).toBe(0);
    expect(vi.mocked(sendTelegram)).not.toHaveBeenCalled();
  });

  it('counts a Telegram send failure as an error without losing the alert (row already inserted)', async () => {
    const { sendTelegram } = await import('@scanner/core');
    vi.mocked(sendTelegram).mockClear();
    vi.mocked(sendTelegram)
      .mockResolvedValueOnce(ok({ ok: true as const }, new Date()))
      .mockResolvedValueOnce(err('telegram HTTP 500'))
      .mockResolvedValueOnce(ok({ ok: true as const }, new Date()));
    // 4th call (accumulation) falls back to the base mock impl (ok).

    const res = await runAlertsOnce(CFG);

    expect(res.fired).toBe(4);
    expect(res.delivered).toBe(3);
    expect(res.errors).toBe(1);
  });

  it('isolates a failing gather phase: other rules still fire, error is counted', async () => {
    const { momentumBreakouts, insertAlerts } = await import('@scanner/core');
    vi.mocked(insertAlerts).mockImplementationOnce(async (cands: AlertCandidate[]) => cands);
    vi.mocked(momentumBreakouts).mockRejectedValueOnce(new Error('db exploded'));

    const res = await runAlertsOnce(CFG);

    // convergence + safety + accumulation still fire (3), momentum gather failed (1 error).
    expect(res.fired).toBe(3);
    expect(res.errors).toBe(1);
  });

  it('isolates a failing accumulation gather phase: the other three rules still fire', async () => {
    const { recentAccumTransitions, insertAlerts } = await import('@scanner/core');
    vi.mocked(insertAlerts).mockImplementationOnce(async (cands: AlertCandidate[]) => cands);
    vi.mocked(recentAccumTransitions).mockRejectedValueOnce(new Error('db exploded'));

    const res = await runAlertsOnce(CFG);

    expect(res.fired).toBe(3);
    expect(res.errors).toBe(1);
  });
});
