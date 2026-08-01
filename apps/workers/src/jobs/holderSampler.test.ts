import { describe, it, expect, vi } from 'vitest';
import { runHolderSampleOnce } from './holderSampler.js';
import { ok, err } from '@scanner/core';

const CA_OK = 'HOLDER_CA_OK';
const CA_NULL = 'HOLDER_CA_NULL';
const CA_ERR = 'HOLDER_CA_ERR';

vi.mock('@scanner/core', async (orig) => {
  const actual = await orig<typeof import('@scanner/core')>();
  return {
    ...actual,
    holderSamplerTargets: vi.fn(async () => [CA_OK, CA_NULL, CA_ERR]),
    insertHolderSample: vi.fn(async () => {}),
    storeRaw: vi.fn(async () => {}),
  };
});

const CFG = { capPerCycle: 15, mcapMin: 300_000, mcapMax: 5_000_000 };

describe('runHolderSampleOnce', () => {
  it('returns zeros without touching the DB when birdeye is disabled', async () => {
    const { holderSamplerTargets } = await import('@scanner/core');
    const adapter = { enabled: false, fetchTokenOverview: vi.fn() } as any;

    const res = await runHolderSampleOnce(adapter, CFG);

    expect(res).toEqual({ sampled: 0, errors: 0 });
    expect(holderSamplerTargets).not.toHaveBeenCalled();
    expect(adapter.fetchTokenOverview).not.toHaveBeenCalled();
  });

  it('samples ok tokens, counts null-holders and fetch errors as errors, and only inserts/stores for the valid one', async () => {
    const { insertHolderSample, storeRaw, holderSamplerTargets } = await import('@scanner/core');
    vi.mocked(insertHolderSample).mockClear();
    vi.mocked(storeRaw).mockClear();

    const rawBody = { data: { holder: 500 } };
    const adapter = {
      enabled: true,
      fetchTokenOverview: vi.fn(async (ca: string) => {
        if (ca === CA_OK) return ok({ holders: 500, raw: rawBody }, new Date());
        if (ca === CA_NULL) return ok({ holders: null, raw: { data: {} } }, new Date());
        if (ca === CA_ERR) return err('birdeye HTTP 500');
        throw new Error(`unexpected ca ${ca}`);
      }),
    } as any;

    const res = await runHolderSampleOnce(adapter, CFG);

    expect(holderSamplerTargets).toHaveBeenCalledWith(CFG.capPerCycle, CFG.mcapMin, CFG.mcapMax);
    expect(res).toEqual({ sampled: 1, errors: 2 });

    expect(insertHolderSample).toHaveBeenCalledTimes(1);
    expect(insertHolderSample).toHaveBeenCalledWith(CA_OK, 500);

    expect(storeRaw).toHaveBeenCalledTimes(1);
    expect(storeRaw).toHaveBeenCalledWith('birdeye', 'token_overview', CA_OK, rawBody);
  });

  it('counts a thrown error from per-token processing without aborting the batch', async () => {
    const { insertHolderSample, holderSamplerTargets } = await import('@scanner/core');
    vi.mocked(holderSamplerTargets).mockResolvedValueOnce([CA_OK, CA_NULL]);
    vi.mocked(insertHolderSample)
      .mockImplementationOnce(async () => { throw new Error('db write failed'); })
      .mockImplementationOnce(async () => {});

    const adapter = {
      enabled: true,
      fetchTokenOverview: vi.fn(async () => ok({ holders: 500, raw: {} }, new Date())),
    } as any;

    const res = await runHolderSampleOnce(adapter, CFG);

    expect(res.errors).toBe(1);
    expect(res.sampled).toBe(1);
  });
});
