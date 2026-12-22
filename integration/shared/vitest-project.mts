import { defineConfig } from 'vitest/config';

export const appProject = (name: string) =>
  defineConfig({
    oxc: {
      decorator: { legacy: true, emitDecoratorMetadata: true },
    },
    test: {
      name,
      include: ['tests/**/*.test.ts'],
      testTimeout: 15_000,
      hookTimeout: 30_000,
    },
  });
