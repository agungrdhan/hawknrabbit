import { describe, it, expect } from 'vitest';
import { computeScore, scanScore, structureScore } from './score.js';
import { DEFAULT_V1_CONFIG } from './config.js';
import type { GateResult } from './gates.js';

const cfg = DEFAULT_V1_CONFIG;

// helper: a gate result with no fails and no unknowns (all pass)
const gatePass: GateResult = {
  passed: true, complete: true,
  gates: { lp: 'pass', mint: 'pass', freeze: 'pass', honeypot: 'pass', supplyConcentration: 'pass' },
  failReasons: [], top10HolderPct: 10,
};
const gateUnknown: GateResult = {
  passed: false, complete: false,
  gates: { lp: 'unknown', mint: 'pass', freeze: 'pass', honeypot: 'unknown', supplyConcentration: 'pass' },
  failReasons: [], top10HolderPct: 10,
};
const gateFail: GateResult = {
  passed: false, complete: false,
  gates: { lp: 'pass', mint: 'fail', freeze: 'pass', honeypot: 'unknown', supplyConcentration: 'pass' },
  failReasons: ['mint authority not revoked'], top10HolderPct: 10,
};

const richSnap = { mcap: 1_000_000, liquidityUsd: 120_000, volume24h: 1_200_000 };

describe('scanScore / structureScore', () => {
  it('scanScore averages vol/mcap, liquidity, and age components', () => {
    // vol/mcap = 1.2 -> 100; liq 120k -> 100; age 24h -> 100 => mean 100
    expect(scanScore(richSnap, 24, cfg)).toBe(100);
  });
  it('scanScore returns null when no component input is available', () => {
    expect(scanScore({ mcap: null, liquidityUsd: null, volume24h: null }, null, cfg)).toBeNull();
  });
  it('structureScore tiers liquidity/mcap ratio', () => {
    // 120k / 1M = 0.12 -> 80
    expect(structureScore(richSnap, cfg)).toBe(80);
  });
  it('structureScore returns null when mcap missing', () => {
    expect(structureScore({ mcap: null, liquidityUsd: 1, volume24h: 1 }, cfg)).toBeNull();
  });
});

describe('computeScore', () => {
  it('renormalizes over available sub-scores (unrated narrative excluded)', () => {
    const r = computeScore({ snapshot: richSnap, ageHours: 24, gate: gateUnknown, narrativeScore: null }, cfg);
    // scan=100 (w15), structure=80 (w15); narrative unrated -> excluded
    // raw = (100*15 + 80*15) / (15+15) = 90 ; multiplier 1 => 90
    expect(r.conviction).toBe(90);
    expect(r.availability).toMatchObject({ scan: true, structure: true, narrative: false });
    expect(r.completeness).toEqual({ active: 2, total: 5, pending: ['narrative', 'onchain', 'community'] });
    expect(r.hardFail).toBe(false);
  });

  it('includes narrative when rated, changing the renormalized conviction', () => {
    const r = computeScore({ snapshot: richSnap, ageHours: 24, gate: gateUnknown, narrativeScore: 60 }, cfg);
    // (100*15 + 80*15 + 60*15) / (45) = 80
    expect(r.conviction).toBe(80);
    expect(r.completeness.active).toBe(3);
    expect(r.subScores.narrative).toBe(60);
  });

  it('unknown gates do NOT zero the score', () => {
    const r = computeScore({ snapshot: richSnap, ageHours: 24, gate: gateUnknown, narrativeScore: null }, cfg);
    expect(r.conviction).toBeGreaterThan(0);
  });

  it('any gate FAIL forces conviction to 0 and sets hardFail', () => {
    const r = computeScore({ snapshot: richSnap, ageHours: 24, gate: gateFail, narrativeScore: 90 }, cfg);
    expect(r.conviction).toBe(0);
    expect(r.hardFail).toBe(true);
  });

  it('conviction is 0 when no sub-score is available', () => {
    const r = computeScore(
      { snapshot: { mcap: null, liquidityUsd: null, volume24h: null }, ageHours: null, gate: gatePass, narrativeScore: null },
      cfg,
    );
    expect(r.conviction).toBe(0);
    expect(r.completeness.active).toBe(0);
  });

  it('stamps the config version', () => {
    const r = computeScore({ snapshot: richSnap, ageHours: 24, gate: gatePass, narrativeScore: null }, cfg);
    expect(r.configVersion).toBe('v1');
    expect(r.marketMultiplier).toBe(1);
  });
});

describe('computeScore — multiplier + edge coverage', () => {
  it('applies marketMultiplier > 1 and clamps to 100', () => {
    const boosted = { ...cfg, marketMultiplier: 1.5 };
    const r = computeScore({ snapshot: richSnap, ageHours: 24, gate: gateUnknown, narrativeScore: null }, boosted);
    // raw 90 * 1.5 = 135 -> clamped to 100
    expect(r.conviction).toBe(100);
    expect(r.marketMultiplier).toBe(1.5);
  });
  it('applies marketMultiplier < 1 as a proportional drag', () => {
    const bear = { ...cfg, marketMultiplier: 0.5 };
    const r = computeScore({ snapshot: richSnap, ageHours: 24, gate: gateUnknown, narrativeScore: null }, bear);
    expect(r.conviction).toBe(45); // 90 * 0.5
  });
  it('an available sub-score of exactly 0 still counts (not treated as unavailable)', () => {
    const strict = { ...cfg, structure: { liqMcapTiers: [{ min: 0.5, score: 80 }] } };
    // structure ratio 0.12 < 0.5 -> tierScore 0 (available, value 0); scan still 100
    const r = computeScore({ snapshot: richSnap, ageHours: 24, gate: gateUnknown, narrativeScore: null }, strict);
    expect(r.availability.structure).toBe(true);
    expect(r.subScores.structure).toBe(0);
    expect(r.conviction).toBe(50); // (100*15 + 0*15) / 30
  });
});

describe('scanScore — partial component availability', () => {
  it('averages only the available components (liquidity only)', () => {
    // only liquidity 120k -> 100; mcap/vol absent, age null => mean [100] = 100
    expect(scanScore({ mcap: null, liquidityUsd: 120_000, volume24h: null }, null, cfg)).toBe(100);
  });
  it('averages two available components (liquidity + age)', () => {
    // liquidity 10k -> 40; age 24h -> 100; vol/mcap absent (mcap null) => mean [40,100] = 70
    expect(scanScore({ mcap: null, liquidityUsd: 10_000, volume24h: 500 }, 24, cfg)).toBe(70);
  });
});
