import type { Repository } from 'typeorm';
import { afterCommit, wrapInTransaction } from 'typeorm-transactional';

import type { Visit } from './visit.entity';

export interface RecordVisitJob {
  page: string;
  failingAttempts?: number;
}

export interface VisitRecordedJob {
  visitId: number;
}

interface Outbox {
  announce: (visit: VisitRecordedJob) => Promise<unknown>;
}

export const createVisits = (repository: Repository<Visit>, outbox: Outbox) => {
  const record = wrapInTransaction(
    async ({ page, failingAttempts = 0 }: RecordVisitJob, attempt: number) => {
      const { id } = await repository.save({ page });
      afterCommit(() => outbox.announce({ visitId: id }));

      if (attempt <= failingAttempts) throw new Error(`attempt ${attempt} failed`);
    },
  );

  const pageOf = async ({ visitId }: VisitRecordedJob) => {
    const visit = await repository.findOneByOrFail({ id: visitId });

    return visit.page;
  };

  return { record, pageOf };
};
