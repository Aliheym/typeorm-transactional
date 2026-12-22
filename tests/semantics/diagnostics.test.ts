import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { afterEach, beforeEach, describe, expect } from 'vitest';

import { added, scenario } from './support/intent';
import { failNextTransactionStart, useLedger } from './support/ledger';
import { Abort, expectToAbort, swallow, writeThenFailWith, writeWith } from './support/outcomes';
import { subject } from './support/subject';

const { runInTransaction, afterCommit } = subject;

const ledger = useLedger();

interface Message {
  transaction?: object;
  action?: string;
  error?: unknown;
  failedAttempt?: number;
}

interface Published {
  event: string;
  message: Message;
}

const operations = ['begin', 'commit', 'rollback', 'savepoint'];

const tracedMoments = ['start', 'asyncEnd', 'error'];

const channelNames = [
  ...operations.flatMap((operation) =>
    tracedMoments.map((moment) => `tracing:typeorm-transactional:${operation}:${moment}`),
  ),
  'typeorm-transactional:retry',
  'typeorm-transactional:hook-error',
];

const published: Published[] = [];

const eventNameOf = (channelName: string, { action }: Message) => {
  const [name, moment] = channelName
    .replace('tracing:', '')
    .replace('typeorm-transactional:', '')
    .split(':');

  return [name, action, moment].filter(Boolean).join(' ');
};

const record = (message: unknown, channelName: string | symbol) => {
  const event = eventNameOf(String(channelName), message as Message);
  published.push({ event, message: message as Message });
};

const events = () => published.map(({ event }) => event);

const startedOperations = () =>
  events()
    .filter((event) => event.endsWith(' start'))
    .map((event) => event.replace(' start', ''));

const messagesOf = (name: string) =>
  published.filter(({ event }) => event === name).map(({ message }) => message);

beforeEach(() => {
  for (const name of channelNames) subscribe(name, record);
});

afterEach(() => {
  for (const name of channelNames) unsubscribe(name, record);
  published.length = 0;
});

describe('transaction events', () => {
  scenario(
    'E01',
    'a commit publishes the start and end of begin and commit',
    added('§6'),
    async () => {
      await runInTransaction(() => ledger.write('a'));

      expect(events()).toEqual([
        'begin start',
        'begin asyncEnd',
        'commit start',
        'commit asyncEnd',
      ]);
    },
  );

  scenario('E02', 'a rollback publishes begin and rollback', added('§6'), async () => {
    await expectToAbort(() => ledger.write('a'));

    expect(startedOperations()).toEqual(['begin', 'rollback']);
  });

  scenario('E03', 'a call that never queries publishes nothing', added('§6'), async () => {
    await runInTransaction(async () => undefined);

    expect(events()).toEqual([]);
  });

  scenario(
    'E04',
    'every event of one transaction carries the same details object',
    added('§6'),
    async () => {
      await runInTransaction(() => ledger.write('a'), { isolationLevel: 'serializable' });
      await runInTransaction(() => ledger.write('b'));

      const [first, second] = messagesOf('begin start').map(({ transaction }) => transaction);
      const [firstCommit, secondCommit] = messagesOf('commit asyncEnd');
      expect(first).toEqual({
        dataSource: 'default',
        database: ledger.dataSource.options.type,
        isolationLevel: 'serializable',
        readOnly: false,
      });
      expect(firstCommit?.transaction).toBe(first);
      expect(secondCommit?.transaction).toBe(second);
      expect(second).not.toBe(first);
    },
  );

  scenario('E05', 'a transaction that cannot begin publishes the error', added('§6'), async () => {
    failNextTransactionStart();

    await swallow(runInTransaction(() => ledger.write('a')));

    const [failure] = messagesOf('begin error');
    expect(failure?.error).toBeInstanceOf(Error);
  });
});

describe('savepoint events', () => {
  scenario(
    'E06',
    'a NESTED call publishes the savepoint it creates and releases',
    added('§6'),
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');
        await writeWith(ledger, 'nested', 'inner');
      });

      expect(startedOperations()).toEqual([
        'begin',
        'savepoint create',
        'savepoint release',
        'commit',
      ]);
    },
  );

  scenario(
    'E07',
    'a failed NESTED call publishes the savepoint rollback',
    added('§6'),
    async () => {
      await runInTransaction(async () => {
        await ledger.write('outer');
        await swallow(writeThenFailWith(ledger, 'nested', 'inner'));
      });

      expect(startedOperations()).toEqual([
        'begin',
        'savepoint create',
        'savepoint rollback',
        'commit',
      ]);
    },
  );
});

describe('retry and hook events', () => {
  scenario(
    'E08',
    'each retry publishes the failed attempt and its error',
    added('§11'),
    async () => {
      const errors = [new Abort('first'), new Abort('second')];
      const failures = [...errors];

      await runInTransaction(
        async () => {
          await ledger.write('a');
          const failure = failures.shift();
          if (failure) throw failure;
        },
        { retry: { attempts: 3, delay: 5, on: () => true } },
      );

      const [firstBegin, secondBegin] = messagesOf('begin start');
      expect(messagesOf('retry')).toEqual([
        { transaction: firstBegin?.transaction, failedAttempt: 1, delay: 5, error: errors[0] },
        { transaction: secondBegin?.transaction, failedAttempt: 2, delay: 5, error: errors[1] },
      ]);
    },
  );

  scenario(
    'E09',
    'a failed hook publishes its error, also with an onHookError',
    added('§7'),
    async () => {
      const failure = new Abort();
      const handled: unknown[] = [];

      await runInTransaction(
        async () => {
          afterCommit(() => {
            throw failure;
          });
        },
        { onHookError: (error) => handled.push(error) },
      );

      expect(messagesOf('hook-error')).toEqual([{ error: failure }]);
      expect(handled).toEqual([failure]);
    },
  );
});
