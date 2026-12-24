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
  app.listen({ port: 0, hostname: '127.0.0.1' });
  const url = `http://127.0.0.1:${app.server?.port}`;

  const close = async () => {
    await app.stop(true);
    await dataSource.destroy();
  };

  return { url, hookLog, close };
};

describe('HTTP requests on Elysia', () => {
  const app = useHttpApp(database, start);

  itKeepsTransactionsCorrectOverHttp(app, database);
});
