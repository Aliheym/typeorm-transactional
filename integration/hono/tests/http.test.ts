import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { serve } from '@hono/node-server';
import { describe } from 'vitest';

import { useDatabase } from '../../shared/database';
import { itKeepsTransactionsCorrectOverHttp, useHttpApp } from '../../shared/http-app';
import { createApp } from '../src/app';
import { connect } from '../src/data-source';
import { Visit } from '../src/visit.entity';
import { createVisits } from '../src/visits';

const database = useDatabase();

const start = async () => {
  const dataSource = await connect(database.options);
  const hookLog: string[] = [];
  const app = createApp(createVisits(dataSource.getRepository(Visit), hookLog));
  const server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' });
  await once(server, 'listening');

  const { port } = server.address() as AddressInfo;
  const close = async () => {
    server.close();
    await dataSource.destroy();
  };

  return { url: `http://127.0.0.1:${port}`, hookLog, close };
};

describe('HTTP requests on Hono', () => {
  const app = useHttpApp(database, start);

  itKeepsTransactionsCorrectOverHttp(app, database);
});
