import type { Source } from './source.js';
import { ok, err, type Result, type TokenSecurity } from '../types/domain.js';

export interface HeliusResult {
  security: TokenSecurity;
  raw: unknown;
}

interface TokenInfo {
  supply?: number;
  decimals?: number;
  mint_authority?: string | null;
  freeze_authority?: string | null;
}

export function parseAssetAuthorities(getAssetResult: unknown): {
  mintAuthorityRevoked: boolean | null;
  freezeAuthorityRevoked: boolean | null;
} {
  const info = (getAssetResult as { token_info?: TokenInfo } | undefined)?.token_info;
  if (!info) return { mintAuthorityRevoked: null, freezeAuthorityRevoked: null };
  const mint =
    'mint_authority' in info ? info.mint_authority == null : null;
  const freeze =
    'freeze_authority' in info ? info.freeze_authority == null : null;
  return { mintAuthorityRevoked: mint, freezeAuthorityRevoked: freeze };
}

/** Pure: convert raw on-chain supply + decimals into UI (human) token units. */
export function deriveUiSupply(
  supply: number | null | undefined,
  decimals: number | null | undefined,
): number | null {
  if (supply == null) return null;
  return supply / Math.pow(10, decimals ?? 0);
}

interface LargestAccount { uiAmount?: number }

export function computeTop10Pct(
  largestAccounts: unknown,
  uiTotalSupply: number | null,
): number | null {
  if (!uiTotalSupply || uiTotalSupply <= 0) return null;
  const accounts = (largestAccounts as LargestAccount[]) ?? [];
  const top10 = accounts.slice(0, 10).reduce((sum, a) => sum + (a.uiAmount ?? 0), 0);
  return (top10 / uiTotalSupply) * 100;
}

export function buildSecurity(
  ca: string,
  authorities: { mintAuthorityRevoked: boolean | null; freezeAuthorityRevoked: boolean | null },
  top10HolderPct: number | null,
  now: Date,
): TokenSecurity {
  return {
    ca,
    mintAuthorityRevoked: authorities.mintAuthorityRevoked,
    freezeAuthorityRevoked: authorities.freezeAuthorityRevoked,
    top10HolderPct,
    lpBurnedOrLocked: null, // not derivable from getAsset/getTokenLargestAccounts in M0
    honeypot: null,         // requires simulation; deferred past M0
    fetchedAt: now,
  };
}

export class HeliusAdapter implements Source<string, HeliusResult> {
  readonly name = 'helius';
  readonly enabled: boolean;
  constructor(private readonly apiKey: string | null) {
    this.enabled = !!apiKey;
  }

  private rpcUrl(): string {
    return `https://mainnet.helius-rpc.com/?api-key=${this.apiKey}`;
  }

  private async rpc(method: string, params: unknown): Promise<unknown> {
    const res = await globalThis.fetch(this.rpcUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: '1', method, params }),
    });
    if (!res.ok) throw new Error(`helius HTTP ${res.status}`);
    const json = (await res.json()) as { result?: unknown; error?: { message?: string } };
    if (json.error) throw new Error(`helius RPC error: ${json.error.message}`);
    return json.result;
  }

  async fetch(ca: string): Promise<Result<HeliusResult>> {
    if (!this.enabled) return err('helius disabled: no api key');
    try {
      const now = new Date();
      const asset = await this.rpc('getAsset', { id: ca });
      const authorities = parseAssetAuthorities(asset);
      const info = (asset as { token_info?: TokenInfo } | undefined)?.token_info;
      const uiSupply = deriveUiSupply(info?.supply, info?.decimals);

      const largest = (await this.rpc('getTokenLargestAccounts', [ca])) as {
        value?: { uiAmount?: number }[];
      };
      const top10 = computeTop10Pct(largest?.value ?? [], uiSupply);

      return ok(
        { security: buildSecurity(ca, authorities, top10, now), raw: { asset, largest } },
        now,
      );
    } catch (e) {
      return err(`helius fetch failed: ${(e as Error).message}`);
    }
  }

  async fetchPumpFunLaunches(): Promise<Result<{ mints: string[]; raw: unknown }>> {
    if (!this.enabled) return err('helius disabled: no api key');
    try {
      const url = `https://api.helius.xyz/v0/addresses/${PUMPFUN_PROGRAM}/transactions?api-key=${this.apiKey}&type=CREATE`;
      const res = await globalThis.fetch(url);
      if (!res.ok) return err(`helius pumpfun HTTP ${res.status}`);
      const body = await res.json();
      return ok({ mints: parsePumpFunCreates(body), raw: body }, new Date());
    } catch (e) {
      return err(`helius pumpfun fetch failed: ${(e as Error).message}`);
    }
  }

  async fetchWalletTransactions(
    wallet: string,
    untilSig?: string,
  ): Promise<Result<{ txs: unknown[]; raw: unknown }>> {
    if (!this.enabled) return err('helius disabled: no api key');
    try {
      const qs = new URLSearchParams({ 'api-key': this.apiKey!, type: 'SWAP', limit: '50' });
      if (untilSig) qs.set('until', untilSig);
      const res = await globalThis.fetch(
        `https://api.helius.xyz/v0/addresses/${wallet}/transactions?${qs.toString()}`,
      );
      if (!res.ok) return err(`helius wallet-txs HTTP ${res.status}`);
      const body = await res.json();
      return ok({ txs: Array.isArray(body) ? body : [], raw: body }, new Date());
    } catch (e) {
      return err(`helius wallet-txs fetch failed: ${(e as Error).message}`);
    }
  }
}

export const PUMPFUN_PROGRAM = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P';

interface EnhancedTx { type?: string; tokenTransfers?: { mint?: string }[] }

const PUMPFUN_MINT_DENYLIST = new Set([
  'So11111111111111111111111111111111111111112', // wSOL
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
]);

/** Pure: mint addresses from Helius enhanced CREATE transactions. Deduped. */
export function parsePumpFunCreates(txs: unknown): string[] {
  if (!Array.isArray(txs)) return [];
  const out: string[] = [];
  for (const tx of txs as EnhancedTx[]) {
    if (tx?.type !== 'CREATE') continue;
    const mint = tx.tokenTransfers?.[0]?.mint;
    if (mint && !PUMPFUN_MINT_DENYLIST.has(mint) && !out.includes(mint)) out.push(mint);
  }
  return out;
}

export interface WalletSwap {
  wallet: string; tokenCa: string; ts: Date;
  side: 'buy' | 'sell'; solAmount: number; tokenAmount: number; txSig: string;
}

const LAMPORTS = 1_000_000_000;

interface SwapLeg {
  userAccount?: string;
  mint?: string;
  rawTokenAmount?: { tokenAmount?: string; decimals?: number };
}
interface SwapEvent {
  nativeInput?: { amount?: string } | null;
  nativeOutput?: { amount?: string } | null;
  tokenInputs?: SwapLeg[];
  tokenOutputs?: SwapLeg[];
}
interface WalletTx { type?: string; signature?: string; timestamp?: number; events?: { swap?: SwapEvent } }

function uiAmount(raw?: { tokenAmount?: string; decimals?: number }): number | null {
  if (!raw?.tokenAmount) return null;
  const n = Number(raw.tokenAmount);
  if (!Number.isFinite(n)) return null;
  return n / Math.pow(10, raw.decimals ?? 0);
}

/** Pure: SOL<->token swaps for a wallet from Helius enhanced SWAP transactions. */
export function parseWalletSwaps(txs: unknown, wallet: string): WalletSwap[] {
  if (!Array.isArray(txs)) return [];
  const out: WalletSwap[] = [];
  for (const tx of txs as WalletTx[]) {
    if (tx?.type !== 'SWAP' || !tx.signature || !tx.timestamp) continue;
    const sw = tx.events?.swap;
    if (!sw) continue;
    const solIn = sw.nativeInput?.amount ? Number(sw.nativeInput.amount) / LAMPORTS : 0;
    const solOut = sw.nativeOutput?.amount ? Number(sw.nativeOutput.amount) / LAMPORTS : 0;
    const ts = new Date(tx.timestamp * 1000);
    // Prefer the leg that belongs to THIS wallet (router/aggregator txs can carry
    // other parties' legs); fall back to [0] only when no userAccount fields exist.
    const pick = (legs?: SwapLeg[]) =>
      legs?.find((l) => l.userAccount === wallet) ?? (legs?.some((l) => l.userAccount) ? undefined : legs?.[0]);
    if (solIn > 0 && (sw.tokenOutputs?.length ?? 0) > 0) {
      const t = pick(sw.tokenOutputs);
      if (!t) continue;
      const amt = uiAmount(t.rawTokenAmount);
      if (t.mint && amt !== null) {
        out.push({ wallet, tokenCa: t.mint, ts, side: 'buy', solAmount: solIn, tokenAmount: amt, txSig: tx.signature });
      }
    } else if (solOut > 0 && (sw.tokenInputs?.length ?? 0) > 0) {
      const t = pick(sw.tokenInputs);
      if (!t) continue;
      const amt = uiAmount(t.rawTokenAmount);
      if (t.mint && amt !== null) {
        out.push({ wallet, tokenCa: t.mint, ts, side: 'sell', solAmount: solOut, tokenAmount: amt, txSig: tx.signature });
      }
    }
    // no SOL leg (token-to-token) -> skipped in v1
  }
  return out;
}
