import 'reflect-metadata';
import type { AbstractHttpAdapter } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { describe, expect, it } from 'vitest';

import { itKeepsTransactionsCorrectOverHttp, useHttpApp } from '../../shared/http-app';
import { AppModule } from '../src/app.module';
import { HookLog } from '../src/hook-log';
import { useDatabases } from './support/databases';

const databases = useDatabases();

const startOn = async (adapter: AbstractHttpAdapter) => {
  const testingModule = await Test.createTestingModule({
    imports: [AppModule.with(databases.options)],
  }).compile();
  const nestApp = testingModule.createNestApplication(adapter, { logger: false });
  await nestApp.listen(0, '127.0.0.1');

  return {
    url: await nestApp.getUrl(),
    hookLog: nestApp.get(HookLog).entries,
    close: () => nestApp.close(),
  };
};

const adapters = [
  { name: 'Express', createAdapter: () => new ExpressAdapter() },
  { name: 'Fastify', createAdapter: () => new FastifyAdapter() },
];

describe.each(adapters)('HTTP requests on NestJS with $name', ({ createAdapter }) => {
  const app = useHttpApp(databases.main, () => startOn(createAdapter()));

  itKeepsTransactionsCorrectOverHttp(app, databases.main);

  it('rolls back in a request-scoped provider', async () => {
    const status = await app.post('/visits/failing-request-scoped');

    expect(status).toBe(500);
    expect(app.hookLog()).toEqual(['rolled back /visits/failing-request-scoped']);
    expect(await databases.main.savedPages()).toEqual([]);
  });
});
