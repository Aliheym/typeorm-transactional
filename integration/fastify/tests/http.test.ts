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
  const url = await app.listen({ port: 0, host: '127.0.0.1' });

  const close = async () => {
    app.server.closeAllConnections();
    await app.close();
    await dataSource.destroy();
  };

  return { url, hookLog, close };
};

describe('HTTP requests on Fastify', () => {
  const app = useHttpApp(database, start);

  itKeepsTransactionsCorrectOverHttp(app, database);
});
