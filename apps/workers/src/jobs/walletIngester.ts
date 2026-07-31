import {
  HeliusAdapter, listWallets, insertWalletEvents, updateWalletCursor, parseWalletSwaps,
  storeRaw, getEnv,
} from '@scanner/core';

/** Poll each active tracked wallet's recent Helius swap history and persist new wallet_events. */
export async function runWalletIngestOnce(
  helius: HeliusAdapter,
): Promise<{ walletsPolled: number; eventsInserted: number; errors: number }> {
  if (!helius.enabled) return { walletsPolled: 0, eventsInserted: 0, errors: 0 };

  let walletsPolled = 0;
  let eventsInserted = 0;
  let errors = 0;

  const active = (await listWallets()).filter((w) => w.active);

  for (const wallet of active) {
    try {
      const res = await helius.fetchWalletTransactions(wallet.address, wallet.lastProcessedSig ?? undefined);
      if (res.status !== 'ok') {
        errors++;
        continue;
      }
      walletsPolled++;

      await storeRaw('helius', 'wallet-txs', null, res.data.raw);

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
