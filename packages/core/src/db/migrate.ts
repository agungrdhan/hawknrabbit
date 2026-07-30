import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import { getEnv } from '../env.js';

export async function runMigrations(): Promise<void> {
  const sql = postgres(getEnv().databaseUrl, { max: 1 });
  const db = drizzle(sql);
  await migrate(db, { migrationsFolder: new URL('../../drizzle', import.meta.url).pathname });
  await sql.end();
}

// Allow `tsx src/db/migrate.ts`
if (import.meta.url === `file://${process.argv[1]}`) {
  runMigrations()
    .then(() => { console.log('migrations applied'); process.exit(0); })
    .catch((e) => { console.error(e); process.exit(1); });
}
