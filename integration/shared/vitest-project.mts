import { defineConfig, type ViteUserConfig } from 'vitest/config';

export const appProject = (name: string, resolve: ViteUserConfig['resolve'] = {}) =>
  defineConfig({
    oxc: {
      decorator: { legacy: true, emitDecoratorMetadata: true },
    },
    resolve,
    test: {
      name,
      include: ['tests/**/*.test.ts'],
      testTimeout: 15_000,
      hookTimeout: 30_000,
    },
  });
