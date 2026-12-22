import express, { type Request, type Response } from 'express';
import { wrapInTransaction } from 'typeorm-transactional';

import type { Visits } from './visits';

const conflict = () => Object.assign(new Error('rejected'), { status: 409 });

export const createApp = (visits: Visits) => {
  const app = express();
  app.use(express.json());

  app.post('/visits', async (request, response) => {
    await visits.record(request.body.page);

    response.status(201).json({ page: request.body.page });
  });

  app.post('/visits/failing', async (request) => {
    await visits.recordThenFail(request.body.page);
  });

  app.post(
    '/visits/rejected-by-route',
    wrapInTransaction(async (request: Request, _response: Response) => {
      await visits.record(request.body.page);

      throw conflict();
    }),
  );

  app.get('/visits/export', async (_request, response) => {
    response.type('text/plain');

    await visits.exportTo(response);
  });

  return app;
};
