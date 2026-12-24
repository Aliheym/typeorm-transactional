import { type ConnectionOptions, Queue, Worker } from 'bullmq';
import type { Repository } from 'typeorm';

import type { Visit } from './visit.entity';
import { createVisits, type RecordVisitJob, type VisitRecordedJob } from './visits';

interface WorkerOptions {
  connection: ConnectionOptions;
  prefix: string;
}

export const startWorkers = (
  repository: Repository<Visit>,
  options: WorkerOptions,
  onVisitRecorded: (page: string) => void,
) => {
  const recorded = new Queue<VisitRecordedJob>('visit-recorded', options);
  const visits = createVisits(repository, {
    announce: (visit) => recorded.add('announce', visit),
  });

  const recordWorker = new Worker<RecordVisitJob>(
    'record-visit',
    (job) => visits.record(job.data, job.attemptsMade + 1),
    { ...options, concurrency: 10 },
  );
  const recordedWorker = new Worker<VisitRecordedJob>(
    'visit-recorded',
    async (job) => onVisitRecorded(await visits.pageOf(job.data)),
    options,
  );

  return {
    close: async () => {
      await recordWorker.close();
      await recordedWorker.close();
      await recorded.close();
    },
  };
};
