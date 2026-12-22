import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { HookLog } from './hook-log';
import { Visit } from './visit.entity';
import { VisitsService } from './visits.service';

@Module({
  imports: [TypeOrmModule.forFeature([Visit])],
  providers: [VisitsService, HookLog],
  exports: [VisitsService, HookLog],
})
export class VisitsModule {}
