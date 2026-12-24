import { Inject, Injectable, Module, type OnModuleInit } from '@nestjs/common';

import { VisitsModule } from './visits.module';
import { VisitsService } from './visits.service';

@Injectable()
export class StartupVisits implements OnModuleInit {
  constructor(@Inject(VisitsService) private readonly visits: VisitsService) {}

  async onModuleInit() {
    await this.visits.recordThenFail('module init').catch(() => undefined);
  }
}

@Module({ imports: [VisitsModule], providers: [StartupVisits] })
export class StartupModule {}
