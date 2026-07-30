import { getDb, closeDb } from './client.js';
import { configVersions } from './schema.js';
import { DEFAULT_V1_CONFIG } from '../scoring/config.js';

/** Idempotently insert the v1 config as the active version. */
export async function seedConfig(): Promise<void> {
  await getDb()
    .insert(configVersions)
    .values({ version: DEFAULT_V1_CONFIG.version, weightsThresholds: DEFAULT_V1_CONFIG, active: true })
    .onConflictDoUpdate({
      target: configVersions.version,
      set: { weightsThresholds: DEFAULT_V1_CONFIG, active: true },
    });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seedConfig()
    .then(async () => { console.log('seeded config v1'); await closeDb(); process.exit(0); })
    .catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
}
