import { resolve } from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      { root: 'tests/unit', test: { name: 'unit' } },
      'tests/semantics/vitest.config.mts',
      'integration/*/vitest.config.mts',
    ],
    coverage: {
      // Relative to a test project, 'src' would also match the src/ folders of the test apps.
      include: [resolve(import.meta.dirname, 'src/**/*.ts')],
      allowExternal: true,
      reporter: [['text', { file: 'report.txt', maxCols: 0, skipFull: true }]],
    },
  },
});
