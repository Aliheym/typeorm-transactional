import { Transform, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Repository } from 'typeorm';
import {
  afterCommit,
  afterCompletion,
  afterRollback,
  runInTransaction,
  wrapInTransaction,
} from 'typeorm-transactional';

import type { Visit } from './visit.entity';

const rowsToLines = () =>
  new Transform({
    writableObjectMode: true,
    transform: ({ page }: Visit, _encoding, done) => done(null, `${page}\n`),
  });

export const createVisits = (repository: Repository<Visit>, hookLog: string[]) => {
  const record = wrapInTransaction(async (page: string) => {
    afterCommit(() => hookLog.push(`committed ${page}`));
    afterRollback(() => hookLog.push(`rolled back ${page}`));

    await repository.insert({ page });
  });

  const recordThenFail = (page: string) =>
    runInTransaction(async () => {
      await record(page);

      throw new Error(`failed after recording ${page}`);
    });

  const exportTo = (destination: Writable) =>
    runInTransaction(async () => {
      afterCompletion(({ status }) => hookLog.push(`export ${status}`));

      const rows = await repository
        .createQueryBuilder('visit')
        .select('visit.page', 'page')
        .stream();
      await pipeline(rows, rowsToLines(), destination);
    });

  return { record, recordThenFail, exportTo };
};

export type Visits = ReturnType<typeof createVisits>;
