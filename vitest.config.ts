import { defineConfig } from 'vitest/config';

// Default run = UNIT tests only. Integration tests (*.integration.test.ts)
// require a live Postgres and are excluded here; run them via
// `npm run test:integration` (see vitest.integration.config.ts).
export default defineConfig({
  test: {
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts', 'apps/**/*.test.tsx'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/*.integration.test.ts'],
    environment: 'node',
  },
});
