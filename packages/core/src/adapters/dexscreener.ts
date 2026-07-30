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
  };
  const metrics: TokenMetrics = {
    ca: requestedCa,
    priceUsd: num(best.priceUsd),
    mcap: best.marketCap ?? best.fdv ?? null,
    liquidityUsd: best.liquidity?.usd ?? null,
    volume24h: best.volume?.h24 ?? null,
    fetchedAt: now,
  };
  return ok({ discovered, metrics }, now);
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
}
