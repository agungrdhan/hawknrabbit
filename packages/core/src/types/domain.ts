export type Result<T> =
  | { status: 'ok'; data: T; fetchedAt: Date }
  | { status: 'stale'; reason: string }
  | { status: 'error'; reason: string };

export function ok<T>(data: T, fetchedAt: Date): Result<T> {
  return { status: 'ok', data, fetchedAt };
}
export function err(reason: string): Result<never> {
  return { status: 'error', reason };
}
export function stale(reason: string): Result<never> {
  return { status: 'stale', reason };
}

export interface DiscoveredToken {
  ca: string;                       // base token mint address
  name: string;
  symbol: string;
  pairCreatedAt: Date | null;
  imageUrl?: string | null;
}

export interface TokenMetrics {
  ca: string;
  priceUsd: number | null;
  mcap: number | null;              // marketCap ?? fdv
  liquidityUsd: number | null;
  volume24h: number | null;
  fetchedAt: Date;
  txns24h?: number | null;
  buys24h?: number | null;
  sells24h?: number | null;
}

export interface TokenSecurity {
  ca: string;
  mintAuthorityRevoked: boolean | null;   // null = could not determine
  freezeAuthorityRevoked: boolean | null;
  top10HolderPct: number | null;           // 0..100
  lpBurnedOrLocked: boolean | null;
  honeypot: boolean | null;
  fetchedAt: Date;
}
