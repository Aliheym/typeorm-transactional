import { describe, expect } from 'vitest';
import { database } from './support/database';
import { added, change, same, scenario } from './support/intent';
import { createBarrier } from './support/latch';
import { useLedger } from './support/ledger';
import { expectTransactionalError } from './support/outcomes';
import { forVersion, subject } from './support/subject';

const { runInTransaction } = subject;

const ledger = useLedger();

const currentIsolation = () => ledger.currentIsolation();

describe('isolation levels', () => {
  scenario('I01', 'without an isolation level, the database default applies', same, async () => {
    expect(await runInTransaction(currentIsolation)).toBe(database.defaultIsolation);
  });

  scenario('I02', 'an isolation level on a new transaction is applied', same, async () => {
    const isolation = await runInTransaction(currentIsolation, { isolationLevel: 'serializable' });

    expect(isolation).toBe('serializable');
  });

  scenario(
    'I03',
    'REQUIRED joins an outer transaction with a stricter isolation level requested',
    change(
      '§6',
      '0.6 silently keeps the outer level; 1.0 rejects with an isolation mismatch error',
    ),
    async () => {
      const outcome = runInTransaction(() =>
        runInTransaction(currentIsolation, { isolationLevel: 'serializable' }),
      );

      await forVersion({
        '0.6': () => expect(outcome).resolves.toBe(database.defaultIsolation),
        '1.0': () => expectTransactionalError(outcome),
      });
    },
    { onlyOn: 'isolationStricterThanDefault' },
  );

  scenario(
    'I04',
    'REQUIRES_NEW applies its own isolation level',
    same,
    async () => {
      const levels = await runInTransaction(
        async () => {
          const inner = await runInTransaction(currentIsolation, {
            propagation: 'requiresNew',
            isolationLevel: 'repeatableRead',
          });
          return { outer: await currentIsolation(), inner };
        },
        { isolationLevel: 'serializable' },
      );

      expect(levels).toEqual({ outer: 'serializable', inner: 'repeatableRead' });
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'I05',
    'NESTED asks for a different isolation level',
    change(
      '§6',
      '0.6 applies it (own transaction); 1.0 rejects, since a savepoint cannot change isolation',
      { compat: '1.0' },
    ),
    async () => {
      const outcome = runInTransaction(() =>
        runInTransaction(currentIsolation, {
          propagation: 'nested',
          isolationLevel: 'serializable',
        }),
      );

      await forVersion({
        '0.6': () => expect(outcome).resolves.toBe('serializable'),
        '1.0': () => expectTransactionalError(outcome),
      });
    },
    { onlyOn: 'isolationStricterThanDefault' },
  );

  scenario(
    'I06',
    'a serialization failure rejects with the database error and is not retried',
    same,
    async () => {
      await ledger.write('seed');
      const bothRead = createBarrier(2);
      let attempts = 0;

      const readThenWrite = (label: string) =>
        runInTransaction(
          async () => {
            attempts += 1;
            await ledger.repository.count();
            await bothRead();
            await ledger.write(label);
          },
          { isolationLevel: 'serializable' },
        );

      const outcomes = await Promise.allSettled([readThenWrite('a'), readThenWrite('b')]);

      const rejections = outcomes.filter((outcome) => outcome.status === 'rejected');
      expect(rejections).toHaveLength(1);
      expect(rejections[0]?.reason).toSatisfy(database.errors.isSerializationFailure);
      expect(attempts).toBe(2);
      expect(await ledger.committedLabels()).toHaveLength(2);
    },
    { onlyOn: 'connectionPool' },
  );

  scenario(
    'I07',
    'a readOnly transaction rejects writes',
    added('§6'),
    async () => {
      const outcome = runInTransaction(() => ledger.write('a'), { readOnly: true });

      await expect(outcome).rejects.toSatisfy(database.errors.isReadOnlyViolation);
      expect(await ledger.committedLabels()).toEqual([]);
    },
    { onlyOn: 'enforcedReadOnly' },
  );

  scenario(
    'I08',
    'REQUIRED asking for a weaker isolation level joins a stricter outer transaction',
    same,
    async () => {
      const outcome = runInTransaction(
        () => runInTransaction(currentIsolation, { isolationLevel: 'readCommitted' }),
        { isolationLevel: 'serializable' },
      );

      await expect(outcome).resolves.toBe('serializable');
    },
  );

  scenario(
    'I13',
    'the mismatch error names the call that asked for the stricter level',
    added('§8'),
    async () => {
      const readBalances = () => currentIsolation();

      const outcome = runInTransaction(() =>
        runInTransaction(readBalances, { isolationLevel: 'serializable' }),
      );

      const error = await expectTransactionalError(outcome, 'IsolationLevelMismatchError');
      expect(error).toMatchObject({ callName: 'readBalances' });
      expect(error.message).toContain('readBalances() asks for serializable');
    },
    { onlyOn: 'isolationStricterThanDefault' },
  );

  scenario(
    'I09',
    'a caught isolation mismatch leaves the outer transaction able to commit',
    added('§6'),
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');
        const inner = runInTransaction(() => ledger.write('inner'), {
          isolationLevel: 'serializable',
        });
        await expectTransactionalError(inner, 'IsolationLevelMismatchError');
      });

      expect(await ledger.committedLabels()).toEqual(['outer']);
    },
    { onlyOn: 'isolationStricterThanDefault' },
  );
});

describe('readOnly where the database cannot enforce it', () => {
  scenario(
    'I12',
    'a readOnly transaction commits its writes on SQLite, which has no per-transaction read-only mode',
    added('§6'),
    async () => {
      await runInTransaction(() => ledger.write('a'), { readOnly: true });

      expect(await ledger.committedLabels()).toEqual(['a']);
    },
    { notOn: 'enforcedReadOnly' },
  );
});
