import { ok, err, type Result } from '../types/domain.js';

const TOKEN_OVERVIEW_URL = 'https://public-api.birdeye.so/defi/token_overview';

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
}
