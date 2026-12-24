import { Inject, Injectable, Scope } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { Transactional } from 'typeorm-transactional';

import { VisitsService } from './visits.service';

@Injectable({ scope: Scope.REQUEST })
export class RequestVisitsService {
  constructor(
    @Inject(REQUEST) private readonly request: { url: string },
    @Inject(VisitsService) private readonly visits: VisitsService,
  ) {}

  @Transactional()
  async recordUrlThenFail() {
    await this.visits.record(this.request.url);

    throw new Error('failed after recording the request');
  }
}
