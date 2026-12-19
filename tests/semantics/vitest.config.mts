import { defineConfig } from 'vitest/config';

export default defineConfig({
  oxc: {
    decorator: { legacy: true, emitDecoratorMetadata: true },
  },
  test: {
    include: ['tests/semantics/**/*.test.ts'],
    testTimeout: 15_000,
    hookTimeout: 30_000,
  },
});
