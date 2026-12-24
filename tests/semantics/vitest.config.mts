import { defineConfig } from 'vitest/config';

export default defineConfig({
  oxc: {
    decorator: { legacy: true, emitDecoratorMetadata: true },
  },
  test: {
    name: 'semantics',
    include: ['**/*.test.ts'],
    testTimeout: 15_000,
    hookTimeout: 30_000,
  },
});
