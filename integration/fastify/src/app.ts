import { PassThrough } from 'node:stream';
import fastify, { type FastifyRequest } from 'fastify';
import { wrapInTransaction } from 'typeorm-transactional';

import type { Visits } from './visits';

interface VisitRequest {
  Body: { page: string };
}

const conflict = () => Object.assign(new Error('rejected'), { statusCode: 409 });

export const createApp = (visits: Visits) => {
  const app = fastify();

  app.post<VisitRequest>('/visits', async (request, reply) => {
    await visits.record(request.body.page);

    return reply.code(201).send({ page: request.body.page });
  });

  app.post<VisitRequest>('/visits/failing', (request) => visits.recordThenFail(request.body.page));

  app.post<VisitRequest>(
    '/visits/rejected-by-route',
    wrapInTransaction(async (request: FastifyRequest<VisitRequest>) => {
      await visits.record(request.body.page);

      throw conflict();
    }),
  );

  app.get('/visits/export', (_request, reply) => {
    const lines = new PassThrough();
    visits.exportTo(lines).catch((error) => lines.destroy(error));

    return reply.type('text/plain').send(lines);
  });

  return app;
};
