import { PassThrough } from 'node:stream';
import { bodyParser } from '@koa/bodyparser';
import Router from '@koa/router';
import Koa, { type Context } from 'koa';
import { wrapInTransaction } from 'typeorm-transactional';

import type { VisitsService } from './visits.service';

const pageFrom = (context: Context) => (context.request.body as { page: string }).page;

export const createApp = (visits: VisitsService) => {
  const router = new Router();

  router.post('/visits', async (context) => {
    const page = pageFrom(context);
    await visits.record(page);

    context.status = 201;
    context.body = { page };
  });

  router.post('/visits/failing', async (context) => {
    await visits.recordThenFail(pageFrom(context));
  });

  router.post(
    '/visits/rejected-by-route',
    wrapInTransaction(async (context: Context) => {
      await visits.record(pageFrom(context));

      context.throw(409);
    }),
  );

  router.get('/visits/export', (context) => {
    const lines = new PassThrough();
    visits.exportTo(lines).catch((error) => lines.destroy(error));

    context.type = 'text/plain';
    context.body = lines;
  });

  const app = new Koa();
  app.silent = true;
  app.use(bodyParser());
  app.use(router.routes());

  return app;
};
