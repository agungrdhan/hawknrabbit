import { defineConfig } from 'vitest/config';

// Integration tests only — require a live Postgres (docker compose up) and
// DATABASE_URL. Run with `npm run test:integration`.
export default defineConfig({
  test: {
    include: ['packages/**/*.integration.test.ts', 'apps/**/*.integration.test.ts'],
    environment: 'node',
    fileParallelism: false,
  },
});
