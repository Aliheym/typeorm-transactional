import type { QueryRunner } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import type { TransactionConnection } from '../../src/connection';
import { QueryRunnerView } from '../../src/query-runner-view';

type Dispose = (() => Promise<void>) | undefined;

const fakeConnection = () => {
  const endSavepoint = vi.fn(async () => {});
  const connection = { isFinished: false, openSavepoint: async () => ({}), endSavepoint };

  return { connection: connection as unknown as TransactionConnection, endSavepoint };
};

const disposableRunner = () => {
  const disposeRealRunner = vi.fn(async () => {});
  const runner = { [Symbol.asyncDispose]: disposeRealRunner } as unknown as QueryRunner;

  return { runner, disposeRealRunner };
};

const disposeOf = (queryRunner: QueryRunner): Dispose =>
  Reflect.get(queryRunner, Symbol.asyncDispose);

describe('a query runner created inside a transaction and declared with `await using`', () => {
  it('leaves the transaction and the real query runner alone when it is disposed', async () => {
    const { connection, endSavepoint } = fakeConnection();
    const { runner, disposeRealRunner } = disposableRunner();
    const { proxy } = new QueryRunnerView(connection, runner);

    await disposeOf(proxy)?.call(proxy);

    expect(disposeRealRunner).not.toHaveBeenCalled();
    expect(endSavepoint).not.toHaveBeenCalled();
  });

  it('leaves a savepoint it started open, for the transactional call to report', async () => {
    const { connection, endSavepoint } = fakeConnection();
    const { runner } = disposableRunner();
    const { proxy } = new QueryRunnerView(connection, runner);
    await proxy.startTransaction();

    await disposeOf(proxy)?.call(proxy);

    expect(endSavepoint).not.toHaveBeenCalled();
  });

  it('stays without a dispose method on a TypeORM version whose query runners have none', () => {
    const { connection } = fakeConnection();
    const { proxy } = new QueryRunnerView(connection, {} as QueryRunner);

    expect(disposeOf(proxy)).toBeUndefined();
  });
});
