const transactionalErrorBrand = Symbol.for('typeorm-transactional.error');

export abstract class TransactionalError extends Error {
  abstract readonly code: string;
  readonly [transactionalErrorBrand] = true;

  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
  }
}

export class TransactionalNotEnabledError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_NOT_ENABLED';

  constructor() {
    super(
      'No DataSource has transactions enabled, so this call would run without a transaction. Call enableTransactional(dataSource) when the app starts.',
    );
  }
}

export class UnknownDataSourceError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_UNKNOWN_DATA_SOURCE';

  constructor(
    readonly requested: string,
    readonly registered: readonly string[],
  ) {
    const registeredList = registered.map((name) => `'${name}'`).join(', ') || 'none';
    super(
      `The DataSource ${requested} does not have transactions enabled (enabled: ${registeredList}). Call enableTransactional(dataSource, { name }) when the app starts.`,
    );
  }
}

export class DataSourceNameTakenError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_DATA_SOURCE_NAME_TAKEN';

  constructor(readonly dataSourceName: string) {
    super(
      `More than one initialized DataSource has transactions enabled under the name '${dataSourceName}'. Give each DataSource its own name in enableTransactional(), or destroy the other one first.`,
    );
  }
}

export class UnsupportedDataSourceError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_UNSUPPORTED_DATA_SOURCE';

  constructor(readonly databaseType: string) {
    super(
      `${databaseType} DataSources write straight to the driver instead of through query runners, so typeorm-transactional cannot manage their transactions. Use the driver's own sessions for them.`,
    );
  }
}

export class CrossDatabaseError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_CROSS_DATABASE';

  constructor(
    readonly claimedDataSource: string,
    readonly requestedDataSource: string,
  ) {
    super(
      `This transaction runs on ${claimedDataSource} and cannot also query ${requestedDataSource}: a transaction across databases is not atomic. Run that work in its own transaction on ${requestedDataSource}, with runInTransaction(fn, { dataSource }) or @Transactional(name).`,
    );
  }
}

export class TransactionBeginError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_BEGIN_FAILED';

  constructor(
    readonly dataSourceName: string,
    cause: unknown,
  ) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    super(
      `Could not begin a transaction on ${dataSourceName}: ${reason}. Check the connection settings and the pool size.`,
      { cause },
    );
  }
}

export class TransactionAlreadyFinishedError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_ALREADY_FINISHED';

  constructor() {
    super(
      'This transaction has already finished: code kept running after its transactional call returned. Await that work inside the call, or start a new transaction for it.',
    );
  }
}

export class TransactionOwnershipError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_OWNERSHIP';

  constructor(readonly method: string) {
    super(
      `${method}() would end the transaction that the transactional call owns. Open a savepoint with startTransaction() on this query runner first, or let the transactional call finish the transaction.`,
    );
  }
}

export class UnfinishedSavepointError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_UNFINISHED_SAVEPOINT';

  constructor(
    readonly dataSourceName: string,
    readonly openSavepoints: number,
  ) {
    super(
      `The transactional call returned while ${openSavepoints} savepoint(s) on ${dataSourceName} were still open, so the transaction was rolled back. Commit or roll back every savepoint started with startTransaction() before returning.`,
    );
  }
}

export type AnyTransactionalError =
  | TransactionalNotEnabledError
  | UnknownDataSourceError
  | DataSourceNameTakenError
  | UnsupportedDataSourceError
  | CrossDatabaseError
  | TransactionBeginError
  | TransactionAlreadyFinishedError
  | TransactionOwnershipError
  | UnfinishedSavepointError;

export type TransactionalErrorCode = AnyTransactionalError['code'];

type TransactionalErrorWithCode<Code extends TransactionalErrorCode> = Extract<
  AnyTransactionalError,
  { code: Code }
>;

const hasTransactionalBrand = (error: unknown): error is AnyTransactionalError =>
  typeof error === 'object' && error !== null && transactionalErrorBrand in error;

export const isTransactionalError = <Code extends TransactionalErrorCode>(
  error: unknown,
  code?: Code,
): error is TransactionalErrorWithCode<Code> => {
  if (!hasTransactionalBrand(error)) return false;

  return code === undefined || error.code === code;
};
