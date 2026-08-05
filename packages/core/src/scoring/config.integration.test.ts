import { describe, it, expect, afterAll, beforeEach } from 'vitest';
import { eq } from 'drizzle-orm';
import { getDb, closeDb } from '../db/client.js';
import { configVersions } from '../db/schema.js';
import { getActiveConfig, __resetConfigCache, DEFAULT_V1_CONFIG, DEFAULT_V5_CONFIG } from './config.js';
import { seedConfig } from '../db/seed.js';

describe('getActiveConfig (requires Postgres + migrations)', () => {
  beforeEach(() => __resetConfigCache());
  afterAll(async () => {
    await seedConfig(); // restore v1/v2/v3/v4 (inactive) + v5 (active) for live data
    await closeDb();
  });

  // NOTE: seedConfig() activates v5 as of the post-dump-entity config work -- when no
  // active row exists, getActiveConfig()'s in-process fallback is DEFAULT_V5_CONFIG too (see
  // config.ts), so this asserts against v5, not the pre-v5 v4 default.
  it('falls back to DEFAULT_V5_CONFIG when no active row exists', async () => {
    await getDb().update(configVersions).set({ active: false });
    __resetConfigCache();
    const cfg = await getActiveConfig();
    expect(cfg.version).toBe('v5');
    expect(cfg.weights).toEqual(DEFAULT_V5_CONFIG.weights);
  });

  it('reads the seeded active row (v5)', async () => {
    await seedConfig();
    __resetConfigCache();
    const cfg = await getActiveConfig();
    expect(cfg.version).toBe('v5');
    expect(cfg.available.onchain).toBe(true);
  });

  it('v1 row still exists (inactive) as the FK-safe historical baseline', async () => {
    await seedConfig();
    const rows = await getDb().select().from(configVersions).where(eq(configVersions.version, 'v1'));
    expect(rows[0]?.active).toBe(false);
    expect((rows[0]?.weightsThresholds as typeof DEFAULT_V1_CONFIG).version).toBe('v1');
  });
});
