import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['test/support/global-setup.ts'],
    // No test reaches a model provider (decision 0080).
    setupFiles: ['test/support/no-model-calls.ts'],
    testTimeout: 15_000,
  },
});
