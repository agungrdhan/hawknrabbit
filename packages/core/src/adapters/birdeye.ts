import { ok, err, type Result } from '../types/domain.js';

const TOKEN_OVERVIEW_URL = 'https://public-api.birdeye.so/defi/token_overview';
const HISTORY_PRICE_URL = 'https://public-api.birdeye.so/defi/history_price';

export interface BirdeyeTokenOverviewResult {
  holders: number | null;
  raw: unknown;
}

/** Pure: holder count from a Birdeye token_overview response. Never throws. */
export function parseTokenOverview(body: unknown): { holders: number | null } {
  const data = (body as { data?: { holder?: unknown } } | undefined)?.data;
  if (!data || typeof data !== 'object') return { holders: null };
  const holder = data.holder;
  return { holders: typeof holder === 'number' && Number.isFinite(holder) ? holder : null };
}

/** Pure: lifetime max daily price from a Birdeye history_price response. Never throws. */
export function parsePriceHistory(body: unknown): { maxPrice: number | null } {
  const items = (body as { data?: { items?: unknown } } | null | undefined)?.data?.items;
  if (!Array.isArray(items)) return { maxPrice: null };
  let max: number | null = null;
  for (const it of items) {
    const v = (it as { value?: unknown } | null | undefined)?.value;
    if (typeof v === 'number' && Number.isFinite(v) && (max == null || v > max)) max = v;
  }
  return { maxPrice: max };
}

export class BirdeyeAdapter {
  readonly name = 'birdeye';
  readonly enabled: boolean;
  constructor(private readonly apiKey: string | null) {
    this.enabled = !!apiKey;
  }

  async fetchTokenOverview(ca: string): Promise<Result<BirdeyeTokenOverviewResult>> {
    if (!this.enabled) return err('birdeye disabled: no api key');
    try {
      const url = `${TOKEN_OVERVIEW_URL}?address=${ca}`;
      const res = await globalThis.fetch(url, {
        headers: {
          'X-API-KEY': this.apiKey!,
          'x-chain': 'solana',
          accept: 'application/json',
        },
      });
      if (!res.ok) return err(`birdeye HTTP ${res.status}`);
      const body = await res.json();
      const { holders } = parseTokenOverview(body);
      return ok({ holders, raw: body }, new Date());
    } catch (e) {
      return err(`birdeye fetch failed: ${(e as Error).message}`);
    }
  }

  async fetchPriceHistory(ca: string, fromUnixSec: number): Promise<Result<{ maxPrice: number | null; raw: unknown }>> {
    if (!this.enabled) return err('birdeye disabled: no api key');
    try {
      const to = Math.floor(Date.now() / 1000);
      const url = `${HISTORY_PRICE_URL}?address=${ca}&address_type=token&type=1D&time_from=${Math.max(0, Math.floor(fromUnixSec))}&time_to=${to}`;
      const res = await globalThis.fetch(url, {
        headers: { 'X-API-KEY': this.apiKey!, 'x-chain': 'solana', accept: 'application/json' },
      });
      if (!res.ok) return err(`birdeye HTTP ${res.status}`);
      const body = await res.json();
      // Birdeye can return HTTP 200 with a success=false envelope (e.g. quota/param
      // errors). Without this check parsePriceHistory silently treats the malformed body
      // as "no items" -> maxPrice null -> the caller stamps it as a permanent empty-history
      // result, never refetching a token that in fact has no real data yet (I4).
      if ((body as { success?: unknown } | null | undefined)?.success !== true) {
        return err('birdeye body success=false');
      }
      return ok({ ...parsePriceHistory(body), raw: body }, new Date());
    } catch (e) {
      return err(`birdeye fetch failed: ${(e as Error).message}`);
    }
  }
}
