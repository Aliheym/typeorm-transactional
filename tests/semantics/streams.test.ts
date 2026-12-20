import { once } from 'node:events';
import { type Readable, Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';

import { describe, expect } from 'vitest';

import { added, same, scenario } from './support/intent';
import { useLedger } from './support/ledger';
import { Abort, expectTransactionalError, swallow } from './support/outcomes';
import { subject } from './support/subject';

const { runInTransaction } = subject;

const ledger = useLedger();

const openStream = () => ledger.dataSource.createQueryRunner().stream('SELECT label FROM ledger');

const streamLabels = () =>
  ledger.repository.createQueryBuilder('entry').select('entry.label', 'label').stream();

const seedRows = (count: number) =>
  ledger.dataSource.query(
    `INSERT INTO ledger (label) SELECT 'row' || n FROM generate_series(1, ${count}) n`,
  );

const slowSink = () => {
  const rows: unknown[] = [];
  const sink = new Writable({
    objectMode: true,
    highWaterMark: 1,
    write: (row, _encoding, done) => {
      rows.push(row);
      setTimeout(done, 1);
    },
  });
  const finished = once(sink, 'finish');

  return { sink, rows, finished };
};

const HUNG = 'still pending after 3 s';

const settleWithin3s = (outcome: Promise<unknown>) => {
  const settled = outcome.then(
    () => 'resolved',
    (error: Error) => `rejected with ${error.constructor.name}`,
  );
  const hung = new Promise<string>((resolve) => setTimeout(() => resolve(HUNG), 3000));

  return Promise.race([settled, hung]);
};

describe('query streams inside a transaction', () => {
  scenario(
    'A40',
    'a query stream read inside the transaction sees its writes',
    added('§5'),
    async () => {
      const labels = await runInTransaction(async () => {
        await ledger.write('a');
        const stream = await openStream();
        const seen: string[] = [];
        for await (const row of stream) seen.push((row as { label: string }).label);

        return seen;
      });

      expect(labels).toEqual(['a']);
    },
  );

  scenario(
    'A41',
    'a query stream returned unread from the transactional call is destroyed and the call rejects',
    added('§5'),
    async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('a');

        return openStream();
      });

      await expectTransactionalError(outcome, 'StreamLeftOpenError');
      expect(await ledger.committedLabels()).toEqual([]);
      expect(await runInTransaction(() => ledger.dataSource.query('SELECT 1 AS one'))).toEqual([
        { one: 1 },
      ]);
    },
  );

  scenario(
    'A42',
    "a query stream read with 'data' events until 'end' commits normally",
    added('§5'),
    async () => {
      const labels = await runInTransaction(async () => {
        await ledger.write('a');
        const stream = await openStream();
        const seen: string[] = [];
        stream.on('data', (row) => {
          seen.push((row as unknown as { label: string }).label);
        });
        await once(stream, 'end');

        return seen;
      });

      expect(labels).toEqual(['a']);
      expect(await ledger.committedLabels()).toEqual(['a']);
    },
  );
});

describe('a stream that is still being read when the transactional call returns', () => {
  scenario(
    'A43',
    'a piped stream that is not awaited delivers every row and the transaction commits after it',
    same,
    async () => {
      await seedRows(500);
      const { sink, rows, finished } = slowSink();

      const outcome = runInTransaction(async () => {
        await ledger.write('written in the transaction');
        const stream = await streamLabels();
        stream.pipe(sink);

        return 'done';
      });

      expect(await settleWithin3s(outcome)).toBe('resolved');

      await finished;

      expect(rows.length).toBe(501);
      expect(await ledger.committedLabels()).toContain('written in the transaction');
    },
  );

  scenario(
    'A47',
    'a piped stream paused by a slow destination while the call awaits other work is not destroyed',
    same,
    async () => {
      await seedRows(500);
      const { sink, rows, finished } = slowSink();

      const outcome = runInTransaction(async () => {
        await ledger.write('written in the transaction');
        const stream = await streamLabels();
        stream.pipe(sink);
        await delay(50);

        return 'done';
      });

      expect(await settleWithin3s(outcome)).toBe('resolved');

      await finished;

      expect(rows.length).toBe(501);
      expect(await ledger.committedLabels()).toContain('written in the transaction');
    },
  );
});

describe('an unread stream when a nested call ends', () => {
  let opened: Readable | undefined;

  const openAndRemember = async () => {
    opened = await openStream();

    return opened;
  };

  const settleAndCleanUp = async (outcome: Promise<unknown>) => {
    const result = await settleWithin3s(outcome);
    opened?.destroy();
    await swallow(outcome);

    return result;
  };

  scenario(
    'A44',
    'a NESTED call that returns an unread stream rejects instead of hanging',
    added('§5'),
    async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('a');
        await runInTransaction(openAndRemember, { propagation: 'nested' });
      });

      expect(await settleAndCleanUp(outcome)).toBe('rejected with StreamLeftOpenError');
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );

  scenario(
    'A45',
    'a NESTED call that opens a stream and then fails rolls back its savepoint and the outer commits',
    added('§5'),
    async () => {
      const failAfterOpening = async () => {
        await openAndRemember();
        throw new Abort();
      };

      const outcome = runInTransaction(async () => {
        await ledger.write('a');
        await swallow(runInTransaction(failAfterOpening, { propagation: 'nested' }));
      });

      expect(await settleAndCleanUp(outcome)).toBe('resolved');
      expect(await ledger.committedLabels()).toEqual(['a']);
    },
  );

  scenario(
    'A46',
    'dataSource.transaction() inside a transaction that returns an unread stream rejects instead of hanging',
    added('§5'),
    async () => {
      const outcome = runInTransaction(async () => {
        await ledger.write('a');
        await ledger.dataSource.transaction(async (manager) => {
          opened = await manager.queryRunner?.stream('SELECT label FROM ledger');

          return opened;
        });
      });

      expect(await settleAndCleanUp(outcome)).toBe('rejected with StreamLeftOpenError');
      expect(await ledger.committedLabels()).toEqual([]);
    },
  );
});
