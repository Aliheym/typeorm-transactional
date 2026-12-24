import { Transform, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { Repository } from 'typeorm';
import { afterCommit, afterCompletion, afterRollback, Transactional } from 'typeorm-transactional';

import type { Visit } from './visit.entity';

const rowsToLines = () =>
  new Transform({
    writableObjectMode: true,
    transform: ({ page }: Visit, _encoding, done) => done(null, `${page}\n`),
  });

@Transactional()
export class VisitsService {
  constructor(
    private readonly visits: Repository<Visit>,
    private readonly hookLog: string[],
  ) {}

  async record(page: string) {
    afterCommit(() => this.hookLog.push(`committed ${page}`));
    afterRollback(() => this.hookLog.push(`rolled back ${page}`));

    await this.visits.insert({ page });
  }

  async recordThenFail(page: string) {
    await this.record(page);

    throw new Error(`failed after recording ${page}`);
  }

  async exportTo(destination: Writable) {
    afterCompletion(({ status }) => this.hookLog.push(`export ${status}`));

    const rows = await this.visits
      .createQueryBuilder('visit')
      .select('visit.page', 'page')
      .stream();
    await pipeline(rows, rowsToLines(), destination);
  }
}
