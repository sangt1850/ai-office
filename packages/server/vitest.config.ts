import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    exclude: ['src/**/*.live.test.ts'],
    // Many tests spawn git, node and HTTP servers; under full-suite load on Windows they can pass 5s
    testTimeout: 15_000,
  },
});
