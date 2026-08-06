import { getDb, closeDb } from './client.js';
import { configVersions } from './schema.js';
import { DEFAULT_V1_CONFIG, DEFAULT_V2_CONFIG, DEFAULT_V3_CONFIG, DEFAULT_V4_CONFIG, DEFAULT_V5_CONFIG, DEFAULT_V6_CONFIG } from '../scoring/config.js';

/**
 * Idempotently insert all six config versions: v1/v2/v3/v4/v5 kept around (inactive) as
 * historical/FK-safe baselines, v6 (post-dump drawdown band 80-85%) active.
 */
export async function seedConfig(): Promise<void> {
  const db = getDb();
  await db
    .insert(configVersions)
    .values({ version: DEFAULT_V1_CONFIG.version, weightsThresholds: DEFAULT_V1_CONFIG, active: false })
    .onConflictDoUpdate({
      target: configVersions.version,
      set: { weightsThresholds: DEFAULT_V1_CONFIG, active: false },
    });
  await db
    .insert(configVersions)
    .values({ version: DEFAULT_V2_CONFIG.version, weightsThresholds: DEFAULT_V2_CONFIG, active: false })
    .onConflictDoUpdate({
      target: configVersions.version,
      set: { weightsThresholds: DEFAULT_V2_CONFIG, active: false },
    });
  await db
    .insert(configVersions)
    .values({ version: DEFAULT_V3_CONFIG.version, weightsThresholds: DEFAULT_V3_CONFIG, active: false })
    .onConflictDoUpdate({
      target: configVersions.version,
      set: { weightsThresholds: DEFAULT_V3_CONFIG, active: false },
    });
  await db
    .insert(configVersions)
    .values({ version: DEFAULT_V4_CONFIG.version, weightsThresholds: DEFAULT_V4_CONFIG, active: false })
    .onConflictDoUpdate({
      target: configVersions.version,
      set: { weightsThresholds: DEFAULT_V4_CONFIG, active: false },
    });
  await db
    .insert(configVersions)
    .values({ version: DEFAULT_V5_CONFIG.version, weightsThresholds: DEFAULT_V5_CONFIG, active: false })
    .onConflictDoUpdate({
      target: configVersions.version,
      set: { weightsThresholds: DEFAULT_V5_CONFIG, active: false },
    });
  await db
    .insert(configVersions)
    .values({ version: DEFAULT_V6_CONFIG.version, weightsThresholds: DEFAULT_V6_CONFIG, active: true })
    .onConflictDoUpdate({
      target: configVersions.version,
      set: { weightsThresholds: DEFAULT_V6_CONFIG, active: true },
    });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seedConfig()
    .then(async () => { console.log('seeded config v1/v2/v3/v4/v5 (inactive) + v6 (active)'); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
