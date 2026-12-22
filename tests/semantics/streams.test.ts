import { once } from 'node:events';
import { type Readable, Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';

import { describe, expect } from 'vitest';

import { database } from './support/database';
import { added, same, scenario } from './support/intent';
import { nextMacrotask } from './support/latch';
import { useLedger } from './support/ledger';
import { Abort, expectTransactionalError, swallow } from './support/outcomes';
import { subject } from './support/subject';

const { runInTransaction, afterCommit, afterRollback } = subject;

const ledger = useLedger();

const openStream = () => ledger.dataSource.createQueryRunner().stream('SELECT label FROM ledger');

const streamLabels = () =>
  ledger.repository.createQueryBuilder('entry').select('entry.label', 'label').stream();

const seedRows = (count: number) =>
  ledger.repository.insert(Array.from({ length: count }, (_, row) => ({ label: `row${row + 1}` })));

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
    { onlyOn: 'queryStreams' },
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
      expect(
        await runInTransaction(() => ledger.dataSource.query("SELECT 'ok' AS status")),
      ).toEqual([{ status: 'ok' }]);
    },
    { onlyOn: 'queryStreams' },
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
    { onlyOn: 'queryStreams' },
  );
});

const queryLedger = (sql: string) => ledger.dataSource.query(sql);

const currentConnectionId = () => database.connectionId(queryLedger);

const killConnection = (id: number) => database.killConnection(queryLedger, id);

const terminateFromAnotherConnection = (id: number) =>
  runInTransaction(() => killConnection(id), { propagation: 'requiresNew' });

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
    { onlyOn: 'queryStreams' },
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
    { onlyOn: 'queryStreams' },
  );

  scenario(
    'A48',
    'a piped stream whose destination goes away before the end rejects instead of hanging',
    added('§5'),
    async () => {
      await seedRows(500);
      let stream: Readable | undefined;
      const disconnectsAfterTenRows = new Writable({
        objectMode: true,
        highWaterMark: 1,
        write: (_row, _encoding, done) => {
          done();
          if (++delivered === 10) disconnectsAfterTenRows.destroy();
        },
      });
      let delivered = 0;

      const outcome = runInTransaction(async () => {
        await ledger.write('a');
        stream = await streamLabels();
        stream.pipe(disconnectsAfterTenRows);
        await delay(50);
      });

      const result = await settleWithin3s(outcome);
      stream?.destroy();
      await swallow(outcome);

      expect(result).toBe('rejected with StreamLeftOpenError');
      expect(await ledger.committedLabels()).not.toContain('a');
    },
    { onlyOn: 'queryStreams' },
  );

  scenario(
    'A49',
    'a piped stream whose destination goes away after the call returned rejects instead of hanging',
    added('§5'),
    async () => {
      await seedRows(2000);
      let stream: Readable | undefined;
      let delivered = 0;
      const disconnectsAfter300Rows = new Writable({
        objectMode: true,
        highWaterMark: 1,
        write: (_row, _encoding, done) => {
          delivered += 1;
          if (delivered === 300) disconnectsAfter300Rows.destroy();
          setImmediate(done);
        },
      });

      const outcome = runInTransaction(async () => {
        await ledger.write('a');
        stream = await streamLabels();
        stream.pipe(disconnectsAfter300Rows);
      });

      const result = await settleWithin3s(outcome);
      stream?.destroy();
      await swallow(outcome);

      expect(result).toBe('rejected with StreamLeftOpenError');
      expect(await ledger.committedLabels()).not.toContain('a');
    },
    { onlyOn: 'queryStreams' },
  );

  scenario(
    'A50',
    'a piped stream whose database connection drops half way settles instead of hanging',
    added('§5'),
    async () => {
      await seedRows(2000);
      let stream: Readable | undefined;
      let connectionId = 0;
      const { sink } = slowSink();

      const outcome = runInTransaction(async () => {
        await ledger.write('a');
        connectionId = await currentConnectionId();
        stream = await streamLabels();
        stream.on('error', () => {});
        stream.pipe(sink);
      });

      const settled = settleWithin3s(outcome);
      await delay(50);
      await killConnection(connectionId);

      const result = await settled;
      stream?.destroy();
      if (result !== HUNG) await swallow(outcome);

      expect(result).not.toBe(HUNG);
      expect(await ledger.committedLabels()).not.toContain('a');
    },
    { onlyOn: 'queryStreams' },
  );

  scenario(
    'A51',
    'a piped stream whose database connection drops while the call is still running settles instead of hanging',
    added('§5'),
    async () => {
      await seedRows(2000);
      let stream: Readable | undefined;
      const { sink } = slowSink();

      const outcome = runInTransaction(async () => {
        await ledger.write('a');
        const pid = await currentConnectionId();
        stream = await streamLabels();
        stream.on('error', () => {});
        stream.pipe(sink);
        await delay(50);
        await terminateFromAnotherConnection(pid);
        await delay(50);
      });

      const result = await settleWithin3s(outcome);
      stream?.destroy();
      if (result !== HUNG) await swallow(outcome);

      expect(result).not.toBe(HUNG);
      expect(await ledger.committedLabels()).not.toContain('a');
    },
    { onlyOn: 'queryStreams' },
  );

  scenario(
    'A52',
    "a stream that reads its first row with once('data') and then pipes the rest commits",
    same,
    async () => {
      await seedRows(500);
      const { sink, rows, finished } = slowSink();

      const outcome = runInTransaction(async () => {
        await ledger.write('written in the transaction');
        const stream = await streamLabels();
        stream.once('data', (first) => {
          rows.push(first);
          stream.pipe(sink);
        });

        return 'done';
      });

      expect(await settleWithin3s(outcome)).toBe('resolved');

      await finished;

      expect(rows.length).toBe(501);
      expect(await ledger.committedLabels()).toContain('written in the transaction');
    },
    { onlyOn: 'queryStreams' },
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
    { onlyOn: 'queryStreams' },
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
    { onlyOn: 'queryStreams' },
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
    { onlyOn: 'queryStreams' },
  );
});

describe('the query behind a stream fails half way (Postgres)', () => {
  const FAILS_AT_ROW_500 = 'SELECT 1 / (500 - n) AS v FROM generate_series(1, 1000) n';

  const openStreamThatFailsHalfWay = () =>
    ledger.dataSource.createQueryRunner().stream(FAILS_AT_ROW_500);

  const discard = () =>
    new Writable({
      objectMode: true,
      write: (_row, _encoding, done) => {
        done();
      },
    });

  const logAndCarryOn = () => {};

  const settled = (outcome: Promise<unknown>) =>
    outcome.then(
      (value) => ({ resolved: value }),
      (error: Error) => ({ rejected: error.constructor.name }),
    );

  const recordHooks = (events: string[]) => {
    afterCommit(() => void events.push('commit'));
    afterRollback(() => void events.push('rollback'));
  };

  scenario(
    'O27',
    'a piped stream that is not awaited and fails half way never reports a commit that did not happen',
    added('§6'),
    async () => {
      const events: string[] = [];

      const outcome = await settled(
        runInTransaction(async () => {
          recordHooks(events);
          await ledger.write('order');
          const stream = await openStreamThatFailsHalfWay();
          stream.on('error', logAndCarryOn);
          stream.pipe(discard());

          return 'done';
        }),
      );
      await nextMacrotask();

      expect({ outcome, events, committed: await ledger.committedLabels() }).toEqual({
        outcome: { rejected: 'UnexpectedRollbackError' },
        events: ['rollback'],
        committed: [],
      });
    },
    { onlyOn: 'abortsTransactionOnStatementError' },
  );

  scenario(
    'O28',
    'a stream read with for await whose failure the call catches never reports a commit that did not happen',
    added('§6'),
    async () => {
      const events: string[] = [];

      const outcome = await settled(
        runInTransaction(async () => {
          recordHooks(events);
          await ledger.write('order');
          try {
            for await (const _row of await openStreamThatFailsHalfWay());
          } catch {
            return 'export failed, handled';
          }

          return 'done';
        }),
      );
      await nextMacrotask();

      expect({ outcome, events, committed: await ledger.committedLabels() }).toEqual({
        outcome: { rejected: 'UnexpectedRollbackError' },
        events: ['rollback'],
        committed: [],
      });
    },
    { onlyOn: 'abortsTransactionOnStatementError' },
  );
});
