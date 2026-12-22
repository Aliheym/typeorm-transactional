import { PassThrough, Readable } from 'node:stream';
import { Elysia, status, t } from 'elysia';
import { wrapInTransaction } from 'typeorm-transactional';

import type { Visits } from './visits';

const visit = { body: t.Object({ page: t.String() }) };

export const createApp = (visits: Visits) =>
  new Elysia()
    .post(
      '/visits',
      async ({ body }) => {
        await visits.record(body.page);

        return status(201, { page: body.page });
      },
      visit,
    )
    .post('/visits/failing', ({ body }) => visits.recordThenFail(body.page), visit)
    .post(
      '/visits/rejected-by-route',
      wrapInTransaction(async ({ body }: { body: { page: string } }) => {
        await visits.record(body.page);

        throw status(409);
      }),
      visit,
    )
    .get('/visits/export', () => {
      const lines = new PassThrough();
      visits.exportTo(lines).catch((error) => lines.destroy(error));

      return new Response(Readable.toWeb(lines) as ReadableStream);
    });
