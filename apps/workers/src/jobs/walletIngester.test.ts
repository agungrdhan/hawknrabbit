import { describe, it, expect, vi } from 'vitest';
import { runWalletIngestOnce } from './walletIngester.js';
import { ok, err, type WalletRow } from '@scanner/core';

function makeWallet(overrides: Partial<WalletRow> & Pick<WalletRow, 'address' | 'active' | 'lastProcessedSig'>): WalletRow {
  return { label: '', source: '', tags: [], createdAt: new Date(), ...overrides };
}

const WALLET_WITH_CURSOR = makeWallet({ address: 'WALLET_A', active: true, lastProcessedSig: 'OLD_SIG' });
const WALLET_NO_CURSOR = makeWallet({ address: 'WALLET_B', active: true, lastProcessedSig: null });
const WALLET_INACTIVE = makeWallet({ address: 'WALLET_C', active: false, lastProcessedSig: null });

// Two parseable SWAP txs for WALLET_A: a buy then a sell, newest (sig2) first --
// matching Helius's newest-first ordering that the job relies on for the cursor.
const WALLET_A_TXS = [
  {
    type: 'SWAP', signature: 'sig2', timestamp: 1753907000,
    events: { swap: {
      nativeInput: null,
      nativeOutput: { amount: '3500000000' },
      tokenInputs: [{ userAccount: 'WALLET_A', mint: 'MEME_1', rawTokenAmount: { tokenAmount: '150000000000', decimals: 6 } }],
      tokenOutputs: [],
    } },
  },
  {
    type: 'SWAP', signature: 'sig1', timestamp: 1753900000,
    events: { swap: {
      nativeInput: { amount: '2000000000' },
      nativeOutput: null,
      tokenInputs: [],
      tokenOutputs: [{ userAccount: 'WALLET_A', mint: 'MEME_1', rawTokenAmount: { tokenAmount: '150000000000', decimals: 6 } }],
    } },
  },
];

vi.mock('@scanner/core', async (orig) => {
  const actual = await orig<typeof import('@scanner/core')>();
  return {
    ...actual,
    listWallets: vi.fn(async () => [WALLET_WITH_CURSOR, WALLET_NO_CURSOR, WALLET_INACTIVE]),
    insertWalletEvents: vi.fn(async (swaps: unknown[]) => swaps.length),
    updateWalletCursor: vi.fn(async () => {}),
    storeRaw: vi.fn(async () => {}),
  };
});

describe('runWalletIngestOnce', () => {
  it('returns zeros without touching the DB when helius is disabled', async () => {
    const { listWallets } = await import('@scanner/core');
    const adapter = { enabled: false, fetchWalletTransactions: vi.fn() } as any;

    const res = await runWalletIngestOnce(adapter);

    expect(res).toEqual({ walletsPolled: 0, eventsInserted: 0, errors: 0 });
    expect(listWallets).not.toHaveBeenCalled();
    expect(adapter.fetchWalletTransactions).not.toHaveBeenCalled();
  });

  it('polls only active wallets, inserts parsed swaps, and advances the cursor to the newest signature', async () => {
    const { updateWalletCursor, storeRaw, insertWalletEvents } = await import('@scanner/core');
    const rawBody = { fake: 'raw-body' };
    const adapter = {
      enabled: true,
      fetchWalletTransactions: vi.fn(async (address: string, untilSig?: string) => {
        if (address === 'WALLET_A') {
          expect(untilSig).toBe('OLD_SIG');
          return ok({ txs: WALLET_A_TXS, raw: rawBody }, new Date());
        }
        if (address === 'WALLET_B') {
          expect(untilSig).toBeUndefined();
          return err('helius wallet-txs HTTP 500');
        }
        throw new Error(`unexpected wallet ${address}`);
      }),
    } as any;

    const res = await runWalletIngestOnce(adapter);

    // WALLET_A: ok fetch -> polled; WALLET_B: err fetch -> errors++, not polled.
    // WALLET_C (inactive) is never attempted.
    expect(adapter.fetchWalletTransactions).toHaveBeenCalledTimes(2);
    expect(adapter.fetchWalletTransactions).not.toHaveBeenCalledWith('WALLET_C', expect.anything());

    expect(res.walletsPolled).toBe(1);
    expect(res.errors).toBe(1);
    expect(res.eventsInserted).toBe(2); // one buy + one sell parsed from WALLET_A_TXS

    expect(storeRaw).toHaveBeenCalledWith('helius', 'wallet-txs', null, rawBody);
    expect(insertWalletEvents).toHaveBeenCalledTimes(1);

    // Cursor advances to sig2 -- the first (newest) tx per Helius's newest-first ordering.
    expect(updateWalletCursor).toHaveBeenCalledWith('WALLET_A', 'sig2');
    expect(updateWalletCursor).not.toHaveBeenCalledWith('WALLET_B', expect.anything());
  });

  it('does not update the cursor when the adapter returns no transactions', async () => {
    const { updateWalletCursor } = await import('@scanner/core');
    vi.mocked(updateWalletCursor).mockClear();
    const { listWallets } = await import('@scanner/core');
    vi.mocked(listWallets).mockResolvedValueOnce([WALLET_NO_CURSOR]);

    const adapter = {
      enabled: true,
      fetchWalletTransactions: vi.fn(async () => ok({ txs: [], raw: {} }, new Date())),
    } as any;

    const res = await runWalletIngestOnce(adapter);

    expect(res).toEqual({ walletsPolled: 1, eventsInserted: 0, errors: 0 });
    expect(updateWalletCursor).not.toHaveBeenCalled();
  });

  it('counts a thrown error from per-wallet processing without aborting the batch', async () => {
    const { insertWalletEvents, listWallets } = await import('@scanner/core');
    vi.mocked(listWallets).mockResolvedValueOnce([WALLET_WITH_CURSOR, WALLET_NO_CURSOR]);
    vi.mocked(insertWalletEvents)
      .mockImplementationOnce(async () => { throw new Error('db write failed'); })
      .mockImplementationOnce(async (swaps: unknown[]) => (swaps as unknown[]).length);

    const adapter = {
      enabled: true,
      fetchWalletTransactions: vi.fn(async () => ok({ txs: WALLET_A_TXS, raw: {} }, new Date())),
    } as any;

    const res = await runWalletIngestOnce(adapter);

    expect(res.errors).toBe(1);
    expect(res.walletsPolled).toBe(2);
  });

  it('does not persist raw responses for empty transaction pages', async () => {
    const { storeRaw, listWallets } = await import('@scanner/core');
    vi.mocked(storeRaw).mockClear();
    vi.mocked(listWallets).mockResolvedValueOnce([WALLET_NO_CURSOR]);

    const adapter = {
      enabled: true,
      fetchWalletTransactions: vi.fn(async () => ok({ txs: [], raw: { fake: 'body' } }, new Date())),
    } as any;

    await runWalletIngestOnce(adapter);

    expect(storeRaw).not.toHaveBeenCalled();
  });

  describe('WALLET_POLL_CAP rotation (isolated module instance -- pollOffset is module-level state)', () => {
    it('caps polling at 15 wallets per cycle and rotates to cover the remainder on the next run', async () => {
      vi.resetModules();
      const { runWalletIngestOnce: freshRun } = await import('./walletIngester.js');
      const { listWallets } = await import('@scanner/core');

      const manyWallets = Array.from({ length: 20 }, (_, i) =>
        makeWallet({ address: `ROT_W${i}`, active: true, lastProcessedSig: null }),
      );
      vi.mocked(listWallets).mockResolvedValue(manyWallets);

      const polledPerRun: Set<string>[] = [];
      const adapter = {
        enabled: true,
        fetchWalletTransactions: vi.fn(async (address: string) => {
          polledPerRun[polledPerRun.length - 1]!.add(address);
          return ok({ txs: [], raw: {} }, new Date());
        }),
      } as any;

      polledPerRun.push(new Set());
      const res1 = await freshRun(adapter);
      expect(res1.walletsPolled).toBe(15);
      expect(polledPerRun[0]!.size).toBe(15);

      polledPerRun.push(new Set());
      const res2 = await freshRun(adapter);
      expect(res2.walletsPolled).toBe(15);
      expect(polledPerRun[1]!.size).toBe(15);

      // Across the two runs every wallet was covered at least once (rotation, not truncation).
      const coveredAcrossBothRuns = new Set([...polledPerRun[0]!, ...polledPerRun[1]!]);
      expect(coveredAcrossBothRuns.size).toBe(20);
      // The second run's batch is not identical to the first -- it picked up the remainder.
      expect([...polledPerRun[1]!].some((a) => !polledPerRun[0]!.has(a))).toBe(true);
    });
  });
});
