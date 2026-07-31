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
});
