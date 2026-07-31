import nextEnv from '@next/env';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
nextEnv.loadEnvConfig(repoRoot);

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
