import { defineConfig } from 'vitest/config';
import path from 'node:path';

// Default run = UNIT tests only. Integration tests (*.integration.test.ts)
// require a live Postgres and are excluded here; run them via
// `npm run test:integration` (see vitest.integration.config.ts).
export default defineConfig({
  resolve: {
    // Mirrors apps/web/tsconfig.json's "@/*" -> "./src/*" path alias — only web uses it,
    // so this is scoped to that app rather than a generic tsconfig-paths plugin.
    alias: { '@': path.resolve(__dirname, 'apps/web/src') },
  },
  test: {
    include: ['packages/**/*.test.ts', 'apps/**/*.test.ts', 'apps/**/*.test.tsx'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/*.integration.test.ts'],
    environment: 'node',
  },
});
