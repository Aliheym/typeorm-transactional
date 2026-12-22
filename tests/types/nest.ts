import { type DynamicModule, Module } from '@nestjs/common';
import { TransactionalModule } from 'typeorm-transactional/nest';
import {
  type TransactionalTestingHooks,
  TransactionalTestingModule,
} from 'typeorm-transactional/nest/testing';

@Module({ imports: [TransactionalModule.forRoot()] })
export class AppModule {}

export const withDataSources: DynamicModule = TransactionalModule.forRoot({
  dataSources: { analytics: { isolationLevel: 'serializable' } },
});

export const testingModule: DynamicModule = TransactionalTestingModule.forRoot({ hooks: 'manual' });

export const flush = (hooks: TransactionalTestingHooks): Promise<void> => hooks.flushCommitHooks();
