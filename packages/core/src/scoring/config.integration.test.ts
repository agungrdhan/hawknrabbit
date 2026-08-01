import { describe, it, expect, afterAll, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import { configVersions } from '../db/schema.js';
import { getActiveConfig, __resetConfigCache, DEFAULT_V1_CONFIG, DEFAULT_V3_CONFIG } from './config.js';
import { seedConfig } from '../db/seed.js';

describe('getActiveConfig (requires Postgres + migrations)', () => {
  beforeEach(() => __resetConfigCache());
  afterAll(async () => {
    await seedConfig(); // restore v1/v2 (inactive) + v3 (active) for live data
    await closeDb();
  });

  // NOTE: seedConfig() activates v3 as of the accumulation-detector config work -- when no
  // active row exists, getActiveConfig()'s in-process fallback is DEFAULT_V3_CONFIG too (see
  // config.ts), so this asserts against v3, not the pre-v3 v2 default.
  it('falls back to DEFAULT_V3_CONFIG when no active row exists', async () => {
    await getDb().update(configVersions).set({ active: false });
    __resetConfigCache();
    const cfg = await getActiveConfig();
    expect(cfg.version).toBe('v3');
    expect(cfg.weights).toEqual(DEFAULT_V3_CONFIG.weights);
  });

  it('reads the seeded active row (v3)', async () => {
    await seedConfig();
    __resetConfigCache();
    const cfg = await getActiveConfig();
    expect(cfg.version).toBe('v3');
    expect(cfg.available.onchain).toBe(true);
  });

  it('v1 row still exists (inactive) as the FK-safe historical baseline', async () => {
    await seedConfig();
    const rows = await getDb().select().from(configVersions).where(eq(configVersions.version, 'v1'));
    expect(rows[0]?.active).toBe(false);
    expect((rows[0]?.weightsThresholds as typeof DEFAULT_V1_CONFIG).version).toBe('v1');
  });
});
