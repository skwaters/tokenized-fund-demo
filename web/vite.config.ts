import { defineConfig } from 'vitest/config';

export default defineConfig({
  // The dashboard reads the contract addresses from ../deployments, one level above this folder.
  server: { fs: { allow: ['..'] } },
  build: { target: 'es2022' },
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
});
