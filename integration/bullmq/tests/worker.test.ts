import { type JobsOptions, Queue, QueueEvents } from 'bullmq';
import type { DataSource } from 'typeorm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { useDatabase } from '../../shared/database';
import { numberedPages } from '../../shared/numbered-pages';
import { connect } from '../src/data-source';
import { Visit } from '../src/visit.entity';
import type { RecordVisitJob } from '../src/visits';
import { startWorkers } from '../src/workers';

const database = useDatabase();

const queueOptions = {
  connection: {
    host: process.env.TEST_REDIS_HOST ?? 'localhost',
    port: Number(process.env.TEST_REDIS_PORT ?? 6380),
  },
  prefix: `integration-bullmq-${process.pid}`,
};

const CONCURRENT_JOBS = 50;

describe('jobs on a BullMQ worker', () => {
  const announcedPages: string[] = [];
  let dataSource: DataSource;
  let workers: ReturnType<typeof startWorkers>;
  let queue: Queue<RecordVisitJob>;
  let queueEvents: QueueEvents;

  beforeAll(async () => {
    dataSource = await connect(database.options);
    workers = startWorkers(dataSource.getRepository(Visit), queueOptions, (page) =>
      announcedPages.push(page),
    );
    queue = new Queue('record-visit', queueOptions);
    queue.setMaxListeners(CONCURRENT_JOBS);
    queueEvents = new QueueEvents('record-visit', queueOptions);
    await queueEvents.waitUntilReady();
  });

  afterAll(async () => {
    await workers.close();
    await queueEvents.close();
    await queue.obliterate({ force: true });
    await queue.close();
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await database.clear();
    announcedPages.length = 0;
  });

  const runJob = async (data: RecordVisitJob, options?: JobsOptions) => {
    const job = await queue.add('record', data, options);

    return job.waitUntilFinished(queueEvents);
  };

  it('commits before a job queued from afterCommit() runs', async () => {
    await runJob({ page: 'home' });

    await vi.waitFor(() => expect(announcedPages).toEqual(['home']));
    expect(await database.savedPages()).toEqual(['home']);
  });

  it('rolls back a failed attempt, and the retry saves the visit once', async () => {
    await runJob({ page: 'home', failingAttempts: 1 }, { attempts: 2 });

    await vi.waitFor(() => expect(announcedPages).toEqual(['home']));
    expect(await database.savedPages()).toEqual(['home']);
  });

  it(`keeps ${CONCURRENT_JOBS} concurrent jobs apart`, async () => {
    const pages = numberedPages(CONCURRENT_JOBS / 2);

    const outcomes = await Promise.allSettled(
      pages.flatMap((page) => [
        runJob({ page }),
        runJob({ page: `failing ${page}`, failingAttempts: 1 }),
      ]),
    );

    expect(outcomes.map(({ status }) => status)).toEqual(
      pages.flatMap(() => ['fulfilled', 'rejected']),
    );
    expect(await database.savedPages()).toEqual(pages);
    await vi.waitFor(() => expect(announcedPages.toSorted()).toEqual(pages));
  });
});
