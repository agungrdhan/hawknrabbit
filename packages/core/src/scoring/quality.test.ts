import { describe, it, expect } from 'vitest';
import { evaluateQuality } from './quality.js';
import { DEFAULT_QUALITY_CONFIG } from './config.js';

const cfg = DEFAULT_QUALITY_CONFIG;
const goodStats = {
  ts: new Date(), topHoldersPct: 10, bundlerPct: 20, phishingPct: 10, insidersPct: 2,
  holders: 900, freshWallets: 150, bundledWallets: 130,
  devPct: null, snipersPct: null, rugPct: null, totalFeesSol: null, athMcap: null,
};
const prevStats = { ...goodStats, ts: new Date(Date.now() - 600_000), freshWallets: 140, bundledWallets: 120 };
const goodMarket = { liquidityUsd: 50_000, volume24h: 250_000, txns24h: 3000 };
const noBuy = { vBuy24hUsd: null, buys24h: null };
const full = { ...goodMarket, latest: goodStats, prev: prevStats, birdeyeHolders: null, ...noBuy };

describe('evaluateQuality — verdict composition', () => {
  it('all ten met -> pass', () => {
    expect(evaluateQuality(full, cfg).verdict).toBe('pass');
  });
  it('one violated market criterion -> fail even when every GMGN stat is null', () => {
    const r = evaluateQuality({ liquidityUsd: 10_000, volume24h: 250_000, txns24h: 3000, latest: null, prev: null, birdeyeHolders: null, ...noBuy }, cfg);
    expect(r.verdict).toBe('fail');
    expect(r.criteria.liquidity.status).toBe('violated');
    expect(r.criteria.bundler.status).toBe('unchecked');
  });
  it('market met + GMGN missing -> unchecked (never pass, never fail)', () => {
    const r = evaluateQuality({ ...goodMarket, latest: null, prev: null, birdeyeHolders: null, ...noBuy }, cfg);
    expect(r.verdict).toBe('unchecked');
  });
  it('missing market data is a violation (no snapshot = not shown in Quality view)', () => {
    const r = evaluateQuality({ liquidityUsd: null, volume24h: 250_000, txns24h: 3000, latest: goodStats, prev: prevStats, birdeyeHolders: null, ...noBuy }, cfg);
    expect(r.criteria.liquidity.status).toBe('violated');
    expect(r.verdict).toBe('fail');
  });
  it('a violated GMGN criterion -> fail (confirmed violation excludes)', () => {
    const r = evaluateQuality({ ...full, latest: { ...goodStats, insidersPct: 9 } }, cfg);
    expect(r.criteria.insiders.status).toBe('violated');
    expect(r.verdict).toBe('fail');
  });
});

describe('thresholds are strict comparisons', () => {
  it('exactly 15% top10 is violated (< is strict)', () => {
    const r = evaluateQuality({ ...full, latest: { ...goodStats, topHoldersPct: 15 } }, cfg);
    expect(r.criteria.top10.status).toBe('violated');
  });
  it('exactly 500 holders is violated (> is strict)', () => {
    const r = evaluateQuality({ ...full, latest: { ...goodStats, holders: 500 } }, cfg);
    expect(r.criteria.holders.status).toBe('violated');
  });
  it('exactly $20K liquidity is violated', () => {
    const r = evaluateQuality({ ...full, liquidityUsd: 20_000 }, cfg);
    expect(r.criteria.liquidity.status).toBe('violated');
  });
});

describe('per-field null -> that criterion unchecked, others still judged', () => {
  it('null bundlerPct -> bundler unchecked, phishing still met', () => {
    const r = evaluateQuality({ ...full, latest: { ...goodStats, bundlerPct: null } }, cfg);
    expect(r.criteria.bundler.status).toBe('unchecked');
    expect(r.criteria.phishing.status).toBe('met');
    expect(r.verdict).toBe('unchecked'); // one unchecked blocks pass
  });
  it('holders falls back to birdeyeHolders when GMGN holders is null', () => {
    const r = evaluateQuality({ ...full, latest: { ...goodStats, holders: null }, birdeyeHolders: 800 }, cfg);
    expect(r.criteria.holders.status).toBe('met');
    const r2 = evaluateQuality({ ...full, latest: { ...goodStats, holders: null }, birdeyeHolders: 300 }, cfg);
    expect(r2.criteria.holders.status).toBe('violated');
  });
});

describe('trend criteria (fresh/bundled: count AND increasing)', () => {
  it('count > threshold with rising prev -> met', () => {
    expect(evaluateQuality(full, cfg).criteria.freshWallets.status).toBe('met');
  });
  it('count > threshold but no prev row -> unchecked', () => {
    const r = evaluateQuality({ ...full, prev: null }, cfg);
    expect(r.criteria.freshWallets.status).toBe('unchecked');
  });
  it('count > threshold but flat/decreasing -> violated', () => {
    const r = evaluateQuality({ ...full, prev: { ...prevStats, freshWallets: 150 } }, cfg);
    expect(r.criteria.freshWallets.status).toBe('violated'); // equal is NOT increasing
  });
  it('count <= threshold -> violated regardless of trend', () => {
    const r = evaluateQuality({ ...full, latest: { ...goodStats, freshWallets: 100 } }, cfg);
    expect(r.criteria.freshWallets.status).toBe('violated'); // exactly 100 is not > 100
  });
  it('prev field null (older fetch lacked it) -> unchecked, not violated', () => {
    const r = evaluateQuality({ ...full, prev: { ...prevStats, freshWallets: null } }, cfg);
    expect(r.criteria.freshWallets.status).toBe('unchecked');
  });
});

describe('red flags (never affect verdict)', () => {
  it('fresh/holders > 40% flags; verdict unchanged', () => {
    const r = evaluateQuality({ ...full, latest: { ...goodStats, freshWallets: 400, holders: 900 } }, cfg);
    expect(r.redFlags.freshRatio).toBe(true);
    expect(['pass', 'fail']).toContain(r.verdict); // flag itself didn't force fail
  });
  it('exactly 40% does not flag; null inputs never flag', () => {
    const r = evaluateQuality({ ...full, latest: { ...goodStats, freshWallets: 360, holders: 900 } }, cfg);
    expect(r.redFlags.freshRatio).toBe(false); // 360/900 = 40% exactly -> not > 40
    const r2 = evaluateQuality({ ...full, latest: { ...goodStats, freshWallets: null } }, cfg);
    expect(r2.redFlags.freshRatio).toBe(false);
  });
  it('bundled ratio uses birdeye holder fallback too', () => {
    const r = evaluateQuality({ ...full, latest: { ...goodStats, holders: null, bundledWallets: 400 }, birdeyeHolders: 900 }, cfg);
    expect(r.redFlags.bundledRatio).toBe(true);
  });
});

describe('avg buy (display only)', () => {
  it('vBuy/buys when both present; null otherwise; zero buys -> null (no divide-by-zero)', () => {
    expect(evaluateQuality({ ...full, vBuy24hUsd: 50_000, buys24h: 1000 }, cfg).avgBuyUsd).toBe(50);
    expect(evaluateQuality({ ...full, vBuy24hUsd: 50_000, buys24h: 0 }, cfg).avgBuyUsd).toBeNull();
    expect(evaluateQuality(full, cfg).avgBuyUsd).toBeNull();
  });
});

describe('detail strings carry real numbers', () => {
  it('violated criteria say measured vs threshold', () => {
    const r = evaluateQuality({ ...full, latest: { ...goodStats, insidersPct: 9 } }, cfg);
    expect(r.criteria.insiders.detail).toContain('9');
    expect(r.criteria.insiders.detail).toContain('5');
  });
  it('unchecked criteria say why', () => {
    const r = evaluateQuality({ ...full, latest: null, prev: null }, cfg);
    expect(r.criteria.bundler.detail).toMatch(/no gmgn data/i);
  });
});
