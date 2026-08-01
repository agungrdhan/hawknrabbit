import { describe, it, expect, vi } from 'vitest';
import { runAccumDetectionOnce } from './accumDetector.js';
import { DEFAULT_ACCUMULATION_CONFIG, type AccumInput } from '@scanner/core';

const CA_WATCH = 'ACCUM_CA_WATCH';   // series crafted to meet exactly 5/6 conditions, no red flags
const CA_NONE = 'ACCUM_CA_NONE';     // empty series -> every condition insufficient
const CA_ERR = 'ACCUM_CA_ERR';       // series builder throws

function hoursAgo(nowMs: number, h: number): Date {
  return new Date(nowMs - h * 3_600_000);
}

/**
 * Hand-built 13-point hourly series (24h span) that satisfies price/holders/buyers/topWallets/
 * liquidity but leaves netBuy insufficient (sells left null throughout, so recentPairs is empty
 * and never reaches minSamples.recent) -- 5/6 met, no red flags => 'watch' under
 * DEFAULT_ACCUMULATION_CONFIG. See packages/core/src/scoring/accumulation.ts for the condition
 * math this was reverse-engineered against.
 */
function buildWatchSeries(): AccumInput {
  const now = Date.now();
  const prices = [1.0, 0.9, 0.8, 0.7, 0.6, 0.5, 0.46, 0.47, 0.46, 0.47, 0.46, 0.47, 0.46];
  const buys = [5, 8, 10, 13, 16, 20, 25, 28, 30, 33, 35, 38, 40];
  const liquidity = [
    100_000, 102_000, 104_000, 106_000, 108_000, 110_000, 112_000,
    114_000, 116_000, 118_000, 120_000, 122_000, 124_000,
  ];
  const points = prices.map((price, i) => ({
    ts: hoursAgo(now, 12 - i),
    price,
    liquidity: liquidity[i]!,
    volume: 500_000,
    buys: buys[i]!,
    sells: null, // keeps netBuy insufficient (recentPairs stays empty) without touching any red flag
  }));
  return {
    points,
    holders: [
      { ts: hoursAgo(now, 12), holders: 100 },
      { ts: hoursAgo(now, 8), holders: 104 },
      { ts: hoursAgo(now, 4), holders: 106 },
      { ts: hoursAgo(now, 0), holders: 108 },
    ],
    top10Pct: [
      { ts: hoursAgo(now, 12), pct: 20 },
      { ts: hoursAgo(now, 0), pct: 20 },
    ],
    tracked: null,
  };
}

function buildEmptySeries(): AccumInput {
  return { points: [], holders: [], top10Pct: [], tracked: null };
}

vi.mock('@scanner/core', async (orig) => {
  const actual = await orig<typeof import('@scanner/core')>();
  return {
    ...actual,
    accumulationTargets: vi.fn(async () => [CA_WATCH, CA_NONE]),
    accumulationSeries: vi.fn(async (ca: string) => {
      if (ca === CA_WATCH) return buildWatchSeries();
      if (ca === CA_NONE) return buildEmptySeries();
      if (ca === CA_ERR) throw new Error('series build failed');
      throw new Error(`unexpected ca ${ca}`);
    }),
    insertAccumulationCheck: vi.fn(async () => {}),
    // detectAccumulation is intentionally NOT overridden -- the real detector runs.
  };
});

describe('runAccumDetectionOnce', () => {
  it('checks both targets with the real detector; watch and none never count as flagged', async () => {
    const { insertAccumulationCheck, accumulationTargets } = await import('@scanner/core');
    vi.mocked(insertAccumulationCheck).mockClear();

    const res = await runAccumDetectionOnce(DEFAULT_ACCUMULATION_CONFIG);

    expect(accumulationTargets).toHaveBeenCalledWith(
      60, DEFAULT_ACCUMULATION_CONFIG.sampler.mcapMin, DEFAULT_ACCUMULATION_CONFIG.sampler.mcapMax,
    );
    expect(res).toEqual({ checked: 2, flagged: 0, errors: 0 });

    expect(insertAccumulationCheck).toHaveBeenCalledTimes(2);
    const [watchCall, noneCall] = vi.mocked(insertAccumulationCheck).mock.calls;
    expect(watchCall![0]).toBe(CA_WATCH);
    expect(watchCall![1].status).toBe('watch');
    expect(watchCall![1].metCount).toBe(5);
    expect(watchCall![2]).toBe(DEFAULT_ACCUMULATION_CONFIG.windowH);

    expect(noneCall![0]).toBe(CA_NONE);
    expect(noneCall![1].status).toBe('none');
    expect(noneCall![1].metCount).toBe(0);
    for (const cond of Object.values(noneCall![1].conditions)) {
      expect(cond.detail).toBe('insufficient data');
    }
  });

  it('counts a thrown error from series-building without aborting the batch', async () => {
    const { accumulationTargets, insertAccumulationCheck } = await import('@scanner/core');
    vi.mocked(accumulationTargets).mockResolvedValueOnce([CA_WATCH, CA_ERR]);
    vi.mocked(insertAccumulationCheck).mockClear();

    const res = await runAccumDetectionOnce(DEFAULT_ACCUMULATION_CONFIG);

    expect(res.checked).toBe(1);
    expect(res.errors).toBe(1);
    expect(insertAccumulationCheck).toHaveBeenCalledTimes(1);
  });
});
