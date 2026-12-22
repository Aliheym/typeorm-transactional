import 'reflect-metadata';
import { Test, type TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import {
  TransactionalTestingHooks,
  TransactionalTestingModule,
} from 'typeorm-transactional/nest/testing';
import type { TransactionalTestingOptions } from 'typeorm-transactional/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { HookLog } from '../src/hook-log';
import { Visit } from '../src/visit.entity';
import { VisitsService } from '../src/visits.service';

const compileWithoutDatabase = (options?: TransactionalTestingOptions) =>
  Test.createTestingModule({
    imports: [TransactionalTestingModule.forRoot(options)],
    providers: [
      VisitsService,
      HookLog,
      { provide: getRepositoryToken(Visit), useValue: { insert: vi.fn() } },
    ],
  }).compile();

describe('TransactionalTestingModule.forRoot()', () => {
  let testingModule: TestingModule;

  afterEach(() => testingModule.close());

  it('runs transactional services with no database, firing hooks as in production', async () => {
    testingModule = await compileWithoutDatabase();

    await testingModule.get(VisitsService).record('home');

    expect(testingModule.get(HookLog).entries).toEqual(['committed home']);
  });

  it("with hooks: 'manual', holds hooks until the test flushes them", async () => {
    testingModule = await compileWithoutDatabase({ hooks: 'manual' });
    const hookLog = testingModule.get(HookLog);

    await testingModule.get(VisitsService).record('home');
    expect(hookLog.entries).toEqual([]);

    await testingModule.get(TransactionalTestingHooks).flushCommitHooks();
    expect(hookLog.entries).toEqual(['committed home']);
  });

  it('flushRollbackHooks() runs the held hooks as after a rollback', async () => {
    testingModule = await compileWithoutDatabase({ hooks: 'manual' });

    await testingModule.get(VisitsService).record('home');
    await testingModule.get(TransactionalTestingHooks).flushRollbackHooks();

    expect(testingModule.get(HookLog).entries).toEqual(['rolled back home']);
  });

  it('requires a DataSource again once the testing module is closed', async () => {
    testingModule = await compileWithoutDatabase();
    const visits = testingModule.get(VisitsService);

    await testingModule.close();

    await expect(visits.record('home')).rejects.toMatchObject({
      code: 'TRANSACTIONAL_NOT_ENABLED',
    });
  });
});
