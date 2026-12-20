import { once } from 'node:events';

import { describe, expect } from 'vitest';

import { added, scenario } from './support/intent';
import { useLedger } from './support/ledger';
import { expectTransactionalError } from './support/outcomes';
import { subject } from './support/subject';

const { runInTransaction } = subject;

const ledger = useLedger();

const openStream = () => ledger.dataSource.createQueryRunner().stream('SELECT label FROM ledger');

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
