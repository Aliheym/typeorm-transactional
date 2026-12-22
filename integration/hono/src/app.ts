import { PassThrough, Readable } from 'node:stream';
import { type Context, Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { wrapInTransaction } from 'typeorm-transactional';

import type { Visits } from './visits';

const pageFrom = async (context: Context) => {
  const { page } = await context.req.json<{ page: string }>();

  return page;
};

export const createApp = (visits: Visits) => {
  const app = new Hono();

  app.post('/visits', async (context) => {
    const page = await pageFrom(context);
    await visits.record(page);

    return context.json({ page }, 201);
  });

  app.post('/visits/failing', async (context) => {
    await visits.recordThenFail(await pageFrom(context));

    return context.body(null, 204);
  });

  app.post(
    '/visits/rejected-by-route',
    wrapInTransaction(async (context: Context) => {
      await visits.record(await pageFrom(context));

      throw new HTTPException(409);
    }),
  );

  app.get('/visits/export', (context) => {
    const lines = new PassThrough();
    visits.exportTo(lines).catch((error) => lines.destroy(error));

    return context.body(Readable.toWeb(lines) as ReadableStream);
  });

  app.onError((error) =>
    error instanceof HTTPException ? error.getResponse() : new Response(null, { status: 500 }),
  );

  return app;
};
