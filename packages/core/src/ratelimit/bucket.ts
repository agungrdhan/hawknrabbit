export interface BucketState {
  tokens: number;
  refilledAt: Date;
}

export interface BucketConfig {
  capacity: number;
  refillPerSec: number;
}

export function refill(state: BucketState, cfg: BucketConfig, now: Date): BucketState {
  const elapsedSec = Math.max(0, (now.getTime() - state.refilledAt.getTime()) / 1000);
  const tokens = Math.min(cfg.capacity, state.tokens + elapsedSec * cfg.refillPerSec);
  return { tokens, refilledAt: now };
}

export function tryConsume(
  state: BucketState,
  cfg: BucketConfig,
  now: Date,
  cost = 1,
): { state: BucketState; allowed: boolean } {
  const refilled = refill(state, cfg, now);
  if (refilled.tokens >= cost) {
    return { state: { ...refilled, tokens: refilled.tokens - cost }, allowed: true };
  }
  return { state: refilled, allowed: false };
}
