export interface Env {
  databaseUrl: string;
  heliusApiKey: string | null;
  birdeyeApiKey: string | null;
}

export function readEnv(source: Record<string, string | undefined>): Env {
  const databaseUrl = source.DATABASE_URL;
  if (!databaseUrl) throw new Error('Missing required env var: DATABASE_URL');
  return {
    databaseUrl,
    heliusApiKey: source.HELIUS_API_KEY ?? null,
    birdeyeApiKey: source.BIRDEYE_API_KEY ?? null,
  };
}

/**
 * Load the repo-root .env into process.env when DATABASE_URL isn't already set.
 * Worker/CLI scripts run via tsx with cwd = a workspace dir, so we resolve the
 * root .env relative to THIS file (packages/core/src -> repo root), not cwd.
 * Never overrides variables already present in the environment.
 */
function loadRootDotenv(): void {
  if (process.env.DATABASE_URL) return;
  try {
    const envPath = new URL('../../../.env', import.meta.url);
    process.loadEnvFile(envPath.pathname); // Node >=21.7; never overrides existing vars
  } catch {
    // No .env file — fine; readEnv will report what's missing.
  }
}

let cached: Env | null = null;
export function getEnv(): Env {
  if (!cached) {
    loadRootDotenv();
    cached = readEnv(process.env);
  }
  return cached;
}
