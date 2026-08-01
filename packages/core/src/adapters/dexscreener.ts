import type { Source } from './source.js';
import {
  ok, err, type Result, type DiscoveredToken, type TokenMetrics,
} from '../types/domain.js';

export const DEXSCREENER_TOKENS_URL = 'https://api.dexscreener.com/latest/dex/tokens';

export interface DexScreenerResult {
  discovered: DiscoveredToken;
  metrics: TokenMetrics;
  raw: unknown;
}

interface DsPair {
  chainId?: string;
  baseToken?: { address?: string; name?: string; symbol?: string };
  priceUsd?: string;
  liquidity?: { usd?: number };
  volume?: { h24?: number };
  marketCap?: number;
  fdv?: number;
  pairCreatedAt?: number;
  info?: { imageUrl?: string };
  txns?: { h24?: { buys?: number; sells?: number } };
}

function txns24hOf(p: DsPair): number | null {
  const buys = p.txns?.h24?.buys ?? null;
  const sells = p.txns?.h24?.sells ?? null;
  if (buys === null && sells === null) return null;
  return (buys ?? 0) + (sells ?? 0);
}

function buysOf(p: DsPair): number | null {
  return p.txns?.h24?.buys ?? null;
}

function sellsOf(p: DsPair): number | null {
  return p.txns?.h24?.sells ?? null;
}

function num(v: unknown): number | null {
  const n = typeof v === 'string' ? parseFloat(v) : typeof v === 'number' ? v : NaN;
  return Number.isFinite(n) ? n : null;
}

export function parseTokenPairs(
  body: unknown,
  requestedCa: string,
  now: Date,
): Result<{ discovered: DiscoveredToken; metrics: TokenMetrics }> {
  const pairs = (body as { pairs?: DsPair[] })?.pairs ?? [];
  const solPairs = pairs.filter(
    (p) => p.chainId === 'solana' && p.baseToken?.address === requestedCa,
  );
  if (solPairs.length === 0) return err(`no solana pair for ${requestedCa}`);

  // Prefer the deepest-liquidity pair as the canonical metrics source.
  const best = solPairs.reduce((a, b) =>
    (b.liquidity?.usd ?? 0) > (a.liquidity?.usd ?? 0) ? b : a,
  );

  const discovered: DiscoveredToken = {
    ca: requestedCa,
    name: best.baseToken?.name ?? '',
    symbol: best.baseToken?.symbol ?? '',
    pairCreatedAt: best.pairCreatedAt ? new Date(best.pairCreatedAt) : null,
    imageUrl: best.info?.imageUrl ?? null,
  };
  const metrics: TokenMetrics = {
    ca: requestedCa,
    priceUsd: num(best.priceUsd),
    mcap: best.marketCap ?? best.fdv ?? null,
    liquidityUsd: best.liquidity?.usd ?? null,
    volume24h: best.volume?.h24 ?? null,
    fetchedAt: now,
    txns24h: txns24hOf(best),
    buys24h: buysOf(best),
    sells24h: sellsOf(best),
  };
  return ok({ discovered, metrics }, now);
}

export const DEXSCREENER_PROFILES_URL = 'https://api.dexscreener.com/token-profiles/latest/v1';
export const DEXSCREENER_BOOSTS_URL = 'https://api.dexscreener.com/token-boosts/latest/v1';

interface FeedItem { chainId?: string; tokenAddress?: string }

/** Pure: solana token addresses from a profiles/boosts feed body. Deduped, order-preserving. */
export function parseTokenFeed(body: unknown): string[] {
  if (!Array.isArray(body)) return [];
  const out: string[] = [];
  for (const item of body as FeedItem[]) {
    const ca = item?.chainId === 'solana' ? item.tokenAddress : undefined;
    if (ca && !out.includes(ca)) out.push(ca);
  }
  return out;
}

/** Pure: group a (possibly multi-token) pairs body by solana base token; deepest liquidity wins. */
export function parseTokenPairsMulti(
  body: unknown,
  now: Date,
  requested?: ReadonlySet<string>,
): Map<string, { discovered: DiscoveredToken; metrics: TokenMetrics }> {
  const out = new Map<string, { discovered: DiscoveredToken; metrics: TokenMetrics }>();
  const rawPairs = (body as { pairs?: DsPair[] } | null)?.pairs;
  if (!Array.isArray(rawPairs)) return out;
  const byCa = new Map<string, DsPair[]>();
  for (const p of rawPairs) {
    const ca = p.chainId === 'solana' ? p.baseToken?.address : undefined;
    if (!ca) continue;
    if (requested && !requested.has(ca)) continue;
    const arr = byCa.get(ca) ?? [];
    arr.push(p);
    byCa.set(ca, arr);
  }
  for (const [ca, pairs] of byCa) {
    const best = pairs.reduce((a, b) => ((b.liquidity?.usd ?? 0) > (a.liquidity?.usd ?? 0) ? b : a));
    out.set(ca, {
      discovered: {
        ca,
        name: best.baseToken?.name ?? '',
        symbol: best.baseToken?.symbol ?? '',
        pairCreatedAt: best.pairCreatedAt ? new Date(best.pairCreatedAt) : null,
        imageUrl: best.info?.imageUrl ?? null,
      },
      metrics: {
        ca,
        priceUsd: num(best.priceUsd),
        mcap: best.marketCap ?? best.fdv ?? null,
        liquidityUsd: best.liquidity?.usd ?? null,
        volume24h: best.volume?.h24 ?? null,
        fetchedAt: now,
        txns24h: txns24hOf(best),
        buys24h: buysOf(best),
        sells24h: sellsOf(best),
      },
    });
  }
  return out;
}

export class DexScreenerAdapter
  implements Source<string, DexScreenerResult>
{
  readonly name = 'dexscreener';
  readonly enabled = true;

  async fetch(ca: string): Promise<Result<DexScreenerResult>> {
    try {
      const res = await globalThis.fetch(`${DEXSCREENER_TOKENS_URL}/${ca}`);
      if (!res.ok) return err(`dexscreener HTTP ${res.status}`);
      const body = await res.json();
      const parsed = parseTokenPairs(body, ca, new Date());
      if (parsed.status !== 'ok') return parsed;
      return ok({ ...parsed.data, raw: body }, parsed.fetchedAt);
    } catch (e) {
      return err(`dexscreener fetch failed: ${(e as Error).message}`);
    }
  }

  async fetchFeed(kind: 'profiles' | 'boosts'): Promise<Result<{ cas: string[]; raw: unknown }>> {
    try {
      const url = kind === 'profiles' ? DEXSCREENER_PROFILES_URL : DEXSCREENER_BOOSTS_URL;
      const res = await globalThis.fetch(url);
      if (!res.ok) return err(`dexscreener ${kind} HTTP ${res.status}`);
      const body = await res.json();
      return ok({ cas: parseTokenFeed(body), raw: body }, new Date());
    } catch (e) {
      return err(`dexscreener ${kind} fetch failed: ${(e as Error).message}`);
    }
  }

  /** Batch lookup; caller chunks to <=30 CAs per call. */
  async fetchBatch(cas: string[]): Promise<Result<{ map: ReturnType<typeof parseTokenPairsMulti>; raw: unknown }>> {
    try {
      const res = await globalThis.fetch(`${DEXSCREENER_TOKENS_URL}/${cas.join(',')}`);
      if (!res.ok) return err(`dexscreener batch HTTP ${res.status}`);
      const body = await res.json();
      return ok({ map: parseTokenPairsMulti(body, new Date(), new Set(cas)), raw: body }, new Date());
    } catch (e) {
      return err(`dexscreener batch fetch failed: ${(e as Error).message}`);
    }
  }
}
