import 'reflect-metadata';
import type { INestApplication } from '@nestjs/common';
import { ExpressAdapter } from '@nestjs/platform-express';
import { FastifyAdapter } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { AppModule } from '../src/app.module';
import { HookLog } from '../src/hook-log';
import { useDatabases } from './support/databases';

const databases = useDatabases();

const adapters = [
  { name: 'Express', createAdapter: () => new ExpressAdapter() },
  { name: 'Fastify', createAdapter: () => new FastifyAdapter() },
];

describe.each(adapters)('HTTP requests on $name', ({ createAdapter }) => {
  let app: INestApplication;
  let hookLog: HookLog;

  beforeAll(async () => {
    const testingModule = await Test.createTestingModule({
      imports: [AppModule.with(databases.options)],
    }).compile();
    app = testingModule.createNestApplication(createAdapter(), { logger: false });
    await app.listen(0, '127.0.0.1');

    hookLog = app.get(HookLog);
  });

  afterAll(() => app.close());

  beforeEach(async () => {
    await databases.clear();
    hookLog.entries.length = 0;
  });

  const post = async (path: string, page?: string) => {
    const response = await fetch(`${await app.getUrl()}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ page }),
    });

    return response.status;
  };

  it('commits and runs the hooks before the response is sent', async () => {
    const status = await post('/visits', 'home');

    expect(status).toBe(201);
    expect(hookLog.entries).toEqual(['committed home']);
    expect(await databases.savedPages()).toEqual(['home']);
  });

  it('rolls back when a service method throws', async () => {
    const status = await post('/visits/failing', 'home');

    expect(status).toBe(500);
    expect(hookLog.entries).toEqual(['rolled back home']);
    expect(await databases.savedPages()).toEqual([]);
  });

  it('rolls back when a transactional route handler throws, and keeps its status', async () => {
    const status = await post('/visits/rejected-by-route', 'home');

    expect(status).toBe(409);
    expect(await databases.savedPages()).toEqual([]);
  });

  it('rolls back in a request-scoped provider', async () => {
    const status = await post('/visits/failing-request-scoped');

    expect(status).toBe(500);
    expect(hookLog.entries).toEqual(['rolled back /visits/failing-request-scoped']);
    expect(await databases.savedPages()).toEqual([]);
  });

  it('keeps 50 concurrent requests apart', async () => {
    const pages = Array.from(
      { length: 25 },
      (_, index) => `page ${String(index).padStart(2, '0')}`,
    );

    const statuses = await Promise.all(
      pages.flatMap((page) => [post('/visits', page), post('/visits/failing', `failing ${page}`)]),
    );

    expect(statuses).toEqual(pages.flatMap(() => [201, 500]));
    expect(await databases.savedPages()).toEqual(pages);
  });
});
