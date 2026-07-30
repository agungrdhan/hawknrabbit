import { fileURLToPath } from 'node:url';
import path from 'node:path';

// Load the repo-root .env (DATABASE_URL, APP_PASSWORD, SESSION_SECRET).
// NOT via @next/env's loadEnvConfig: Next has already loaded+cached env for
// apps/web before this config runs, making that call a silent no-op.
// process.loadEnvFile (Node >=21.7) is cache-free and never overrides
// variables already present in the environment.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
try {
  process.loadEnvFile(path.join(repoRoot, '.env'));
} catch {
  // No .env — fine (e.g. CI/production where real env vars are set).
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  transpilePackages: ['@scanner/core'],
  // @scanner/core's source uses NodeNext-style relative imports ending in
  // `.js` that actually resolve to `.ts` files (e.g. `./db/client.js`).
  // Webpack only maps that extension when this experimental flag is set;
  // without it, transpiling the package's raw TS source fails to resolve
  // its own internal imports.
  experimental: {
    extensionAlias: {
      '.js': ['.ts', '.tsx', '.js'],
    },
  },
};
export default nextConfig;
