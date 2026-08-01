import { getDb, closeDb } from './client.js';
import { configVersions } from './schema.js';
import { DEFAULT_V1_CONFIG, DEFAULT_V2_CONFIG, DEFAULT_V3_CONFIG } from '../scoring/config.js';

/**
 * Idempotently insert all three config versions: v1/v2 kept around (inactive) as
 * historical/FK-safe baselines, v3 (accumulation detector thresholds) active.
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
    .values({ version: DEFAULT_V3_CONFIG.version, weightsThresholds: DEFAULT_V3_CONFIG, active: true })
    .onConflictDoUpdate({
      target: configVersions.version,
      set: { weightsThresholds: DEFAULT_V3_CONFIG, active: true },
    });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seedConfig()
    .then(async () => { console.log('seeded config v1/v2 (inactive) + v3 (active)'); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
