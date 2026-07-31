import { describe, it, expect } from 'vitest';
import { rankHarvestCandidates } from './wallets.js';
import type { WalletSwap } from '../adapters/helius.js';

function swap(partial: Partial<WalletSwap> & Pick<WalletSwap, 'wallet' | 'ts' | 'side' | 'solAmount'>): WalletSwap {
  return {
    tokenCa: 'MEME_1',
    tokenAmount: 1,
    txSig: `${partial.wallet}-${partial.ts.getTime()}-${partial.side}`,
    ...partial,
  };
}

const t = (isoMinuteOffset: number) => new Date(2026, 0, 1, 0, isoMinuteOffset);

describe('rankHarvestCandidates', () => {
  it('orders earliest buyer first', () => {
    const swaps: WalletSwap[] = [
      swap({ wallet: 'LATE', ts: t(10), side: 'buy', solAmount: 1 }),
      swap({ wallet: 'EARLY', ts: t(1), side: 'buy', solAmount: 1 }),
      swap({ wallet: 'MID', ts: t(5), side: 'buy', solAmount: 1 }),
    ];
    const ranked = rankHarvestCandidates(swaps, new Set(), 10);
    expect(ranked.map((r) => r.address)).toEqual(['EARLY', 'MID', 'LATE']);
  });

  it('computes realizedSol as sells minus buys within the fetched window', () => {
    const swaps: WalletSwap[] = [
      swap({ wallet: 'W1', ts: t(1), side: 'buy', solAmount: 2 }),
      swap({ wallet: 'W1', ts: t(5), side: 'sell', solAmount: 3.5 }),
    ];
    const ranked = rankHarvestCandidates(swaps, new Set(), 10);
    expect(ranked).toHaveLength(1);
    expect(ranked[0]).toMatchObject({ address: 'W1', realizedSol: 1.5 });
    expect(ranked[0]!.firstBuyTs).toEqual(t(1));
  });

  it('tie-breaks equal firstBuyTs by realizedSol descending', () => {
    const swaps: WalletSwap[] = [
      swap({ wallet: 'LOW_PROFIT', ts: t(1), side: 'buy', solAmount: 2 }),
      swap({ wallet: 'LOW_PROFIT', ts: t(2), side: 'sell', solAmount: 2.1 }),
      swap({ wallet: 'HIGH_PROFIT', ts: t(1), side: 'buy', solAmount: 1 }),
      swap({ wallet: 'HIGH_PROFIT', ts: t(2), side: 'sell', solAmount: 5 }),
    ];
    const ranked = rankHarvestCandidates(swaps, new Set(), 10);
    expect(ranked.map((r) => r.address)).toEqual(['HIGH_PROFIT', 'LOW_PROFIT']);
  });

  it('excludes already-tracked wallets', () => {
    const swaps: WalletSwap[] = [
      swap({ wallet: 'TRACKED', ts: t(1), side: 'buy', solAmount: 1 }),
      swap({ wallet: 'NEW', ts: t(2), side: 'buy', solAmount: 1 }),
    ];
    const ranked = rankHarvestCandidates(swaps, new Set(['TRACKED']), 10);
    expect(ranked.map((r) => r.address)).toEqual(['NEW']);
  });

  it('excludes wallets with no buy leg (sell-only in this window has no entry point)', () => {
    const swaps: WalletSwap[] = [swap({ wallet: 'SELL_ONLY', ts: t(1), side: 'sell', solAmount: 1 })];
    const ranked = rankHarvestCandidates(swaps, new Set(), 10);
    expect(ranked).toEqual([]);
  });

  it('caps the result length', () => {
    const swaps: WalletSwap[] = Array.from({ length: 5 }, (_, i) =>
      swap({ wallet: `W${i}`, ts: t(i), side: 'buy', solAmount: 1 }),
    );
    const ranked = rankHarvestCandidates(swaps, new Set(), 2);
    expect(ranked).toHaveLength(2);
    expect(ranked.map((r) => r.address)).toEqual(['W0', 'W1']);
  });
});
