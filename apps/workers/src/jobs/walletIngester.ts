import {
  HeliusAdapter, listWallets, insertWalletEvents, updateWalletCursor, parseWalletSwaps,
  storeRaw, getEnv,
} from '@scanner/core';

// Cap how many active wallets get polled per cycle so a growing tracked-wallet
// list can't make each ingest run (and the Helius call volume behind it) grow
// unbounded. Rotates through the active set round-robin across calls so every
// wallet eventually gets polled, least-recently-polled first, without needing
// a schema change. The durable upgrade is a persistent `last_polled_at`
// column (or per-wallet cursor timestamp) so rotation survives process
// restarts and isn't just an in-memory offset.
const WALLET_POLL_CAP = 15;
let pollOffset = 0;

/** Poll a capped, rotating batch of active tracked wallets' recent Helius swap history and persist new wallet_events. */
export async function runWalletIngestOnce(
  helius: HeliusAdapter,
): Promise<{ walletsPolled: number; eventsInserted: number; errors: number }> {
  if (!helius.enabled) return { walletsPolled: 0, eventsInserted: 0, errors: 0 };

  let walletsPolled = 0;
  let eventsInserted = 0;
  let errors = 0;

  const active = (await listWallets()).filter((w) => w.active);

  const start = pollOffset % Math.max(1, active.length);
  const batch = [...active, ...active].slice(start, start + Math.min(WALLET_POLL_CAP, active.length));
  pollOffset = start + batch.length;

  for (const wallet of batch) {
    try {
      const res = await helius.fetchWalletTransactions(wallet.address, wallet.lastProcessedSig ?? undefined);
      if (res.status !== 'ok') {
        errors++;
        continue;
      }
      walletsPolled++;

      // Skip persisting empty pages -- an idle wallet returns the same "no txs"
      // body every cycle, and storing it just grows raw_responses for nothing.
      if (res.data.txs.length > 0) {
        await storeRaw('helius', 'wallet-txs', null, res.data.raw);
      }

      const swaps = parseWalletSwaps(res.data.txs, wallet.address);
      eventsInserted += await insertWalletEvents(swaps);

      // Helius returns newest-first; only advance the cursor when there's an actual signature.
      const newestSig = (res.data.txs as { signature?: string }[])[0]?.signature;
      if (newestSig) await updateWalletCursor(wallet.address, newestSig);
    } catch (e) {
      errors++;
      console.error(`wallet ingest failed for ${wallet.address}:`, (e as Error).message);
    }
  }

  return { walletsPolled, eventsInserted, errors };
}

// Entrypoint: `npm run wallet-ingester`
if (import.meta.url === `file://${process.argv[1]}`) {
  const env = getEnv();
  const adapter = new HeliusAdapter(env.heliusApiKey);
  if (!adapter.enabled) { console.error('Set HELIUS_API_KEY to run wallet ingestion'); process.exit(1); }
  const { closeDb } = await import('@scanner/core');
  runWalletIngestOnce(adapter)
    .then(async (r) => { console.log('wallet-ingest', r); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
