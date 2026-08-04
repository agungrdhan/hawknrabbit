import { describe, it, expect, vi, beforeEach } from 'vitest';
import { runPostDumpDetectionOnce } from './postDumpDetector.js';
import { DEFAULT_POSTDUMP_CONFIG } from '@scanner/core';

const CA_PASS = 'PD_DETECTOR_CA_PASS'; // series/detail crafted to make evaluatePostDump pass all 15 criteria
const CA_ERR = 'PD_DETECTOR_CA_ERR';   // series builder throws

const cfg = DEFAULT_POSTDUMP_CONFIG;

// Same fixture shape as scoring/postdump.test.ts's "all 15 met -> pass" happy path.
const gmgnGood = {
  ts: new Date(), topHoldersPct: 15, bundlerPct: 20, phishingPct: 10, insidersPct: 0,
  holders: 1000, freshWallets: null, bundledWallets: null,
  devPct: 0, snipersPct: 30, rugPct: 20, totalFeesSol: 80, athMcap: 1_000_000,
};

function passSeries() {
  // rising with periodic dips = higher lows; 98 points >= minPricePoints and matches
  // maLongH + windowH (50 + 48) used by the real detector's series-fetch window.
  const rising = Array.from({ length: 98 }, (_, i) => 1 + i * 0.01 + (i % 7 === 3 ? -0.02 : 0));
  return {
    hourlyPrices: rising, currentMcap: 80_000, observedAthMcap: 900_000,
    vol24Now: 50_000, vol24Prev: 30_000,
  };
}

vi.mock('@scanner/core', async (orig) => {
  const actual = await orig<typeof import('@scanner/core')>();
  return {
    ...actual,
    postDumpTargets: vi.fn(async () => [CA_PASS, CA_ERR]),
    postDumpSeries: vi.fn(async (ca: string) => {
      if (ca === CA_PASS) return passSeries();
      throw new Error('series build failed');
    }),
    tokenDetail: vi.fn(async (ca: string) => {
      if (ca === CA_PASS) return { wsLatest: gmgnGood, birdeyeHolders: null, liquidityUsd: 30_000 };
      throw new Error('unexpected detail lookup');
    }),
    insertPostDumpCheck: vi.fn(async () => {}),
    // evaluatePostDump is intentionally NOT overridden -- the real evaluator runs.
  };
});

describe('runPostDumpDetectionOnce', () => {
  // clearAllMocks resets .calls/.mock.results but keeps the fixed vi.fn() implementations
  // above (postDumpTargets's return value, etc.) intact -- same pattern as
  // accumDetector.test.ts / gmgnStats.test.ts.
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('checks both targets with the real evaluator; one passes, one throws', async () => {
    const { postDumpTargets, postDumpSeries, insertPostDumpCheck } = await import('@scanner/core');

    const res = await runPostDumpDetectionOnce(cfg);

    expect(postDumpTargets).toHaveBeenCalledWith(cfg.detector.capPerCycle, cfg.minLiquidityUsd, cfg.minAthMcap);
    // Promoted minor: the series fetch window is maLongH + windowH (long MA needs history
    // beyond the criteria window itself) -- pin the exact call shape.
    expect(postDumpSeries).toHaveBeenCalledWith(CA_PASS, cfg.maLongH + cfg.windowH);
    expect(res).toEqual({ checked: 1, passed: 1, errors: 1 });

    expect(insertPostDumpCheck).toHaveBeenCalledTimes(1);
    const [caArg, resultArg, windowHArg] = vi.mocked(insertPostDumpCheck).mock.calls[0]!;
    expect(caArg).toBe(CA_PASS);
    expect(resultArg.verdict).toBe('pass');
    expect(windowHArg).toBe(cfg.windowH);
  });

  it('a targets-query failure does not throw out of the tick -- returns errors:1, checked:0', async () => {
    const { postDumpTargets, insertPostDumpCheck } = await import('@scanner/core');
    vi.mocked(postDumpTargets).mockImplementationOnce(async () => { throw new Error('targets query failed'); });

    const res = await runPostDumpDetectionOnce(cfg);

    expect(res).toEqual({ checked: 0, passed: 0, errors: 1 });
    expect(insertPostDumpCheck).not.toHaveBeenCalled();
  });
});
