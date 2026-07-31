export interface Env {
  databaseUrl: string;
  heliusApiKey: string | null;
}

export function readEnv(source: Record<string, string | undefined>): Env {
  const databaseUrl = source.DATABASE_URL;
  if (!databaseUrl) throw new Error('Missing required env var: DATABASE_URL');
  return {
    databaseUrl,
    heliusApiKey: source.HELIUS_API_KEY ?? null,
  };
}

let cached: Env | null = null;
export function getEnv(): Env {
  if (!cached) cached = readEnv(process.env);
  return cached;
}
