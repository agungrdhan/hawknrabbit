import { describe, it, expect, afterAll, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import { configVersions } from '../db/schema.js';
import { getActiveConfig, __resetConfigCache, DEFAULT_V1_CONFIG, DEFAULT_V2_CONFIG } from './config.js';
import { seedConfig } from '../db/seed.js';

describe('getActiveConfig (requires Postgres + migrations)', () => {
  beforeEach(() => __resetConfigCache());
  afterAll(async () => {
    await seedConfig(); // restore v1 (inactive) + v2 (active) for live data
    await closeDb();
  });

  it('falls back to DEFAULT_V2_CONFIG when no active row exists', async () => {
    await getDb().update(configVersions).set({ active: false });
    __resetConfigCache();
    const cfg = await getActiveConfig();
    expect(cfg.version).toBe('v2');
    expect(cfg.weights).toEqual(DEFAULT_V2_CONFIG.weights);
  });

  it('reads the seeded active row (v2)', async () => {
    await seedConfig();
    __resetConfigCache();
    const cfg = await getActiveConfig();
    expect(cfg.version).toBe('v2');
    expect(cfg.available.onchain).toBe(true);
  });

  it('v1 row still exists (inactive) as the FK-safe historical baseline', async () => {
    await seedConfig();
    const rows = await getDb().select().from(configVersions).where(eq(configVersions.version, 'v1'));
    expect(rows[0]?.active).toBe(false);
    expect((rows[0]?.weightsThresholds as typeof DEFAULT_V1_CONFIG).version).toBe('v1');
  });
});
