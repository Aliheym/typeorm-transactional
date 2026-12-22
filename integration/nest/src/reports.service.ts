import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { Transactional } from 'typeorm-transactional';

import { Visit } from './visit.entity';

@Injectable()
export class ReportsService {
  constructor(@InjectRepository(Visit, 'reporting') private readonly visits: Repository<Visit>) {}

  @Transactional('reporting')
  async recordThenFail(page: string) {
    await this.visits.insert({ page });

    throw new Error(`failed after reporting ${page}`);
  }

  count() {
    return this.visits.count();
  }
}
