import { resolve } from 'node:path';

import { appProject } from '../shared/vitest-project.mts';

const librarySource = resolve(import.meta.dirname, '../../src');

const resolveLibraryToSource = {
  alias: [
    { find: /^typeorm-transactional$/, replacement: `${librarySource}/index.ts` },
    { find: /^typeorm-transactional\/(.+)$/, replacement: `${librarySource}/$1/index.ts` },
  ],
  dedupe: ['@nestjs/common', '@nestjs/typeorm', 'typeorm'],
};

const measuresCoverage = process.env.TEST_LIBRARY === 'source';

export default appProject('nest', measuresCoverage ? resolveLibraryToSource : {});
