import { describe, it, expect, afterAll, beforeEach } from 'vitest';
import { getDb, closeDb } from '../db/client.js';
import { configVersions } from '../db/schema.js';
import { getActiveConfig, __resetConfigCache, DEFAULT_V1_CONFIG } from './config.js';
import { seedConfig } from '../db/seed.js';
import { eq } from 'drizzle-orm';

describe('getActiveConfig (requires Postgres + migrations)', () => {
  beforeEach(() => __resetConfigCache());
  afterAll(async () => {
    await getDb().delete(configVersions).where(eq(configVersions.version, 'v1'));
    await closeDb();
  });

  it('falls back to DEFAULT_V1_CONFIG when no active row exists', async () => {
    await getDb().delete(configVersions).where(eq(configVersions.version, 'v1'));
    __resetConfigCache();
    const cfg = await getActiveConfig();
    expect(cfg.version).toBe('v1');
    expect(cfg.weights).toEqual(DEFAULT_V1_CONFIG.weights);
  });

  it('reads the seeded active row', async () => {
    await seedConfig();
    __resetConfigCache();
    const cfg = await getActiveConfig();
    expect(cfg.version).toBe('v1');
    expect(cfg.available.onchain).toBe(false);
  });
});
