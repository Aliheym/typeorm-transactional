import { Transform, type Writable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Inject, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import {
  afterCommit,
  afterCompletion,
  afterRollback,
  runInTransaction,
  Transactional,
} from 'typeorm-transactional';

import { HookLog } from './hook-log';
import { Visit } from './visit.entity';

const rowsToLines = () =>
  new Transform({
    writableObjectMode: true,
    transform: ({ page }: Visit, _encoding, done) => done(null, `${page}\n`),
  });

@Injectable()
export class VisitsService {
  constructor(
    @InjectRepository(Visit) private readonly visits: Repository<Visit>,
    @Inject(HookLog) private readonly hookLog: HookLog,
  ) {}

  @Transactional()
  async record(page: string) {
    afterCommit(() => this.hookLog.add(`committed ${page}`));
    afterRollback(() => this.hookLog.add(`rolled back ${page}`));

    await this.visits.insert({ page });
  }

  @Transactional()
  async recordThenFail(page: string) {
    await this.record(page);

    throw new Error(`failed after recording ${page}`);
  }

  @Transactional()
  async exportTo(destination: Writable) {
    afterCompletion(({ status }) => this.hookLog.add(`export ${status}`));

    const rows = await this.visits
      .createQueryBuilder('visit')
      .select('visit.page', 'page')
      .stream();
    await pipeline(rows, rowsToLines(), destination);
  }

  isolationLevel() {
    return runInTransaction(async () => {
      const [row] = await this.visits.query('SHOW transaction_isolation');

      return row.transaction_isolation as string;
    });
  }

  async pages() {
    const visits = await this.visits.find({ order: { page: 'ASC' } });

    return visits.map(({ page }) => page);
  }
}
