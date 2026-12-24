import 'reflect-metadata';
import {
  type BeforeApplicationShutdown,
  type DynamicModule,
  Inject,
  Injectable,
  type ModuleMetadata,
  type OnApplicationShutdown,
} from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { runInTransaction } from 'typeorm-transactional';
import { TransactionalModule } from 'typeorm-transactional/nest';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppModule, type AppOptions } from '../src/app.module';
import { HookLog } from '../src/hook-log';
import { ReportsService } from '../src/reports.service';
import { Visit } from '../src/visit.entity';
import { VisitsModule } from '../src/visits.module';
import { VisitsService } from '../src/visits.service';
import { useDatabases } from './support/databases';

const databases = useDatabases();

@Injectable()
class ShutdownVisits implements BeforeApplicationShutdown {
  constructor(@Inject(VisitsService) private readonly visits: VisitsService) {}

  async beforeApplicationShutdown() {
    await this.visits.record('shutdown');
  }
}

const globalModuleWith = (provider: OnApplicationShutdown): DynamicModule => ({
  module: class GlobalModule {},
  global: true,
  providers: [{ provide: 'provider', useValue: provider }],
});

describe('TransactionalModule.forRoot()', () => {
  let app: TestingModule | undefined;

  const start = async (metadata: ModuleMetadata) => {
    const testingModule = await Test.createTestingModule(metadata).compile();
    app = await testingModule.init();

    return app;
  };

  const startApp = (
    transactional?: AppOptions['transactional'],
    otherModules: DynamicModule[] = [],
  ) =>
    start({
      imports: [AppModule.with({ ...databases.options, transactional }), ...otherModules],
    });

  const closeApp = async () => {
    const closing = app;
    app = undefined;

    await closing?.close();
  };

  afterEach(async () => {
    await closeApp();
    await databases.main.clear();
  });

  it('enables transactions before onModuleInit runs in any module', async () => {
    const started = await startApp();

    expect(started.get(HookLog).entries).toEqual(['rolled back module init']);
    expect(await databases.main.savedPages()).toEqual([]);
  });

  it('keeps transactions enabled for the shutdown hooks of other modules', async () => {
    await start({
      imports: [AppModule.with(databases.options), VisitsModule],
      providers: [ShutdownVisits],
    });

    await closeApp();

    expect(await databases.main.savedPages()).toEqual(['shutdown']);
  });

  it('keeps a transaction that is still running at shutdown in one piece', async () => {
    const { promise: firstWriteDone, resolve: finishFirstWrite } = Promise.withResolvers<void>();
    const { promise: shutdownStarted, resolve: startShutdown } = Promise.withResolvers<void>();
    const waitsForJob = {
      onApplicationShutdown: async () => {
        startShutdown();
        await job;
      },
    };
    const started = await start({
      imports: [
        TypeOrmModule.forRoot({
          ...databases.options.database,
          entities: [Visit],
          synchronize: true,
        }),
        globalModuleWith(waitsForJob),
        TransactionalModule.forRoot(),
      ],
    });
    const visits = started.get(DataSource).getRepository(Visit);

    const job = runInTransaction(async () => {
      await visits.insert({ page: 'before shutdown' });
      finishFirstWrite();
      await shutdownStarted;
      await visits.insert({ page: 'during shutdown' });
      throw new Error('job failed');
    }).catch(() => undefined);
    await firstWriteDone;
    await closeApp();

    expect(await databases.main.savedPages()).toEqual([]);
  });

  it('disables transactions once the app is closed', async () => {
    await startApp();
    await closeApp();

    await expect(runInTransaction(async () => undefined)).rejects.toMatchObject({
      code: 'TRANSACTIONAL_NOT_ENABLED',
    });
  });

  it('enables only the default DataSource when none is listed', async () => {
    const started = await startApp();
    const reports = started.get(ReportsService);

    await expect(reports.recordThenFail('home')).rejects.toMatchObject({
      code: 'TRANSACTIONAL_UNKNOWN_DATA_SOURCE',
      registered: ['default'],
    });
  });

  it('enables each listed DataSource under its TypeORM name, with its defaults', async () => {
    const started = await startApp({
      dataSources: { default: { isolationLevel: 'serializable' }, reporting: {} },
    });
    const visits = started.get(VisitsService);
    const reports = started.get(ReportsService);

    expect(await visits.isolationLevel()).toBe('serializable');
    await expect(reports.recordThenFail('home')).rejects.toThrow('failed after reporting home');
    expect(await reports.count()).toBe(0);
  });

  it('retries a service method when its DataSource is listed with retry', async () => {
    const started = await startApp({
      dataSources: { default: { retry: { attempts: 3, delay: 0, on: () => true } } },
    });
    const { entries } = started.get(HookLog);
    entries.length = 0;
    const record = vi.spyOn(started.get(VisitsService), 'record');

    const outcome = started.get(VisitsService).recordThenFail('home');

    await expect(outcome).rejects.toThrow('failed after recording home');
    expect(record).toHaveBeenCalledTimes(3);
    expect(entries).toEqual(['rolled back home']);
  });

  it('still enables the default DataSource when only others are listed', async () => {
    const started = await startApp({ dataSources: { reporting: {} } });
    const visits = started.get(VisitsService);

    await expect(visits.recordThenFail('home')).rejects.toThrow('failed after recording home');
    expect(await databases.main.savedPages()).toEqual([]);
  });

  it('keeps the options of the default DataSource when another module lists only others', async () => {
    const started = await startApp(
      { dataSources: { default: { isolationLevel: 'serializable' } } },
      [TransactionalModule.forRoot({ dataSources: { reporting: {} } })],
    );

    expect(await started.get(VisitsService).isolationLevel()).toBe('serializable');
  });

  it('starts without a default DataSource when others are listed', async () => {
    const reporting = { ...databases.options.reportingDatabase, name: 'reporting' };

    await start({
      imports: [
        TypeOrmModule.forRoot(reporting),
        TransactionalModule.forRoot({ dataSources: { reporting: {} } }),
      ],
    });

    await expect(runInTransaction(async () => 'done')).resolves.toBe('done');
  });

  it.each([
    { options: undefined, missing: 'DataSource' },
    { options: { dataSources: { analytics: {} } }, missing: 'analyticsDataSource' },
  ])('fails to start when $missing does not exist', async ({ options, missing }) => {
    const starting = start({ imports: [TransactionalModule.forRoot(options)] });

    await expect(starting).rejects.toThrow(missing);
  });
});
