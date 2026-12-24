import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import type { TestDatabase } from './database';
import { numberedPages } from './numbered-pages';

export interface RunningApp {
  url: string;
  hookLog: string[];
  close: () => Promise<unknown>;
}

export const useHttpApp = (database: TestDatabase, start: () => Promise<RunningApp>) => {
  let app: RunningApp;

  beforeAll(async () => {
    app = await start();
  });

  afterAll(() => app.close());

  beforeEach(async () => {
    await database.clear();
    app.hookLog.length = 0;
  });

  return {
    hookLog: () => app.hookLog,
    get: (path: string, init?: RequestInit) => fetch(`${app.url}${path}`, init),
    post: async (path: string, page?: string) => {
      const response = await fetch(`${app.url}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ page }),
      });
      await response.text();

      return response.status;
    },
  };
};

export type HttpApp = ReturnType<typeof useHttpApp>;

export const itKeepsTransactionsCorrectOverHttp = (app: HttpApp, database: TestDatabase) => {
  it('commits and runs the hooks before the response is sent', async () => {
    const status = await app.post('/visits', 'home');

    expect(status).toBe(201);
    expect(app.hookLog()).toEqual(['committed home']);
    expect(await database.savedPages()).toEqual(['home']);
  });

  it('rolls back when a service call throws', async () => {
    const status = await app.post('/visits/failing', 'home');

    expect(status).toBe(500);
    expect(app.hookLog()).toEqual(['rolled back home']);
    expect(await database.savedPages()).toEqual([]);
  });

  it('rolls back when a transactional route handler throws, and keeps its status', async () => {
    const status = await app.post('/visits/rejected-by-route', 'home');

    expect(status).toBe(409);
    expect(app.hookLog()).toEqual(['rolled back home']);
    expect(await database.savedPages()).toEqual([]);
  });

  it('keeps 50 concurrent requests apart', async () => {
    const pages = numberedPages(25);

    const statuses = await Promise.all(
      pages.flatMap((page) => [
        app.post('/visits', page),
        app.post('/visits/failing', `failing ${page}`),
      ]),
    );

    expect(statuses).toEqual(pages.flatMap(() => [201, 500]));
    expect(await database.savedPages()).toEqual(pages);
  });

  it('streams rows to the response inside a transaction', async () => {
    await database.fillWithLongPages(2_000);

    const response = await app.get('/visits/export');
    const lines = (await response.text()).trimEnd().split('\n');

    expect(response.status).toBe(200);
    expect(lines).toHaveLength(2_000);
    await vi.waitFor(() => expect(app.hookLog()).toEqual(['export committed']));
  });

  it('ends the transaction when the client disconnects from a streamed response', async () => {
    const moreRowsThanSocketsBuffer = 30_000;
    await database.fillWithLongPages(moreRowsThanSocketsBuffer);
    const client = new AbortController();

    const response = await app.get('/visits/export', { signal: client.signal });
    await response.body?.getReader().read();
    expect(app.hookLog()).toEqual([]);
    client.abort();

    await vi.waitFor(() => expect(app.hookLog()).toEqual(['export rolledBack']), {
      timeout: 5_000,
    });
  });
};
