import { PassThrough } from 'node:stream';
import { Body, Controller, Get, HttpException, Inject, Post, StreamableFile } from '@nestjs/common';
import { Transactional } from 'typeorm-transactional';

import { RequestVisitsService } from './request-visits.service';
import { VisitsService } from './visits.service';

interface VisitBody {
  page: string;
}

@Controller('visits')
export class VisitsController {
  constructor(
    @Inject(VisitsService) private readonly visits: VisitsService,
    @Inject(RequestVisitsService) private readonly requestVisits: RequestVisitsService,
  ) {}

  @Post()
  async record(@Body() { page }: VisitBody) {
    await this.visits.record(page);

    return { page };
  }

  @Post('failing')
  recordThenFail(@Body() { page }: VisitBody) {
    return this.visits.recordThenFail(page);
  }

  @Post('failing-request-scoped')
  recordRequestThenFail() {
    return this.requestVisits.recordUrlThenFail();
  }

  @Transactional()
  @Post('rejected-by-route')
  async recordThenReject(@Body() { page }: VisitBody) {
    await this.visits.record(page);

    throw new HttpException('rejected', 409);
  }

  @Get('export')
  export() {
    const lines = new PassThrough();
    this.visits.exportTo(lines).catch((error) => lines.destroy(error));

    return new StreamableFile(lines, { type: 'text/plain' });
  }
}
