import { describe, it, expect, beforeEach } from 'vitest';
import { readEnv } from './env.js';

describe('readEnv', () => {
  it('reads DATABASE_URL and optional HELIUS_API_KEY/BIRDEYE_API_KEY from a source object', () => {
    const env = readEnv({ DATABASE_URL: 'postgres://x', HELIUS_API_KEY: 'abc', BIRDEYE_API_KEY: 'xyz' });
    expect(env.databaseUrl).toBe('postgres://x');
    expect(env.heliusApiKey).toBe('abc');
    expect(env.birdeyeApiKey).toBe('xyz');
  });

  it('allows a missing HELIUS_API_KEY (null)', () => {
    const env = readEnv({ DATABASE_URL: 'postgres://x' });
    expect(env.heliusApiKey).toBeNull();
  });

  it('allows a missing BIRDEYE_API_KEY (null)', () => {
    const env = readEnv({ DATABASE_URL: 'postgres://x' });
    expect(env.birdeyeApiKey).toBeNull();
  });

  it('throws when DATABASE_URL is missing', () => {
    expect(() => readEnv({})).toThrow(/DATABASE_URL/);
  });
});
