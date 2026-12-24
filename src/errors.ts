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
      'No DataSource has transactions enabled, so this call would run without a transaction. Call enableTransactional(dataSource) when the app starts, or import TransactionalModule.forRoot() in NestJS.',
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
      `The DataSource ${requested} does not have transactions enabled (enabled: ${registeredList}). Call enableTransactional(dataSource, { name }) when the app starts, or list it in TransactionalModule.forRoot({ dataSources }) in NestJS.`,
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
      `The transactional call returned while ${openSavepoints} savepoint(s) on ${dataSourceName} were still open, so the transaction was rolled back. Usually an await is missing: await every dataSource.transaction() and 'nested' call, and end every savepoint started with startTransaction() before returning. For work that should not hold up this call, use propagation 'requiresNew'.`,
    );
  }
}

export class StreamLeftOpenError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_STREAM_LEFT_OPEN';

  constructor(readonly dataSource: string) {
    super(
      `A query stream on ${dataSource} had no reader left before it ended: it was never read, or its destination went away. The stream was destroyed and the transaction rolled back. Read or pipe the stream to its end inside the call (pipeline() ends it when the destination fails), or return it from a call with propagation 'notSupported' so it gets its own connection.`,
    );
  }
}

const describeCall = (callName: string | undefined) =>
  callName ? `the transactional call ${callName}()` : 'a transactional call';

const unexpectedRollbackMessages = {
  failedCall: (callName) =>
    `The transaction was rolled back because ${describeCall(callName)} inside it failed and its error was caught. To carry on after an inner failure, give the inner call propagation 'nested', list the error in noRollbackFor, or mark a read-only inner call with readOnly: true.`,
  requestedByJoinedCall: () =>
    'The transaction was rolled back because a call that joined it used currentTransaction().setRollbackOnly(). To roll back without an error, call setRollbackOnly() in the call that started the transaction.',
  failedStatement: () =>
    "The transaction was rolled back because a statement inside it failed and its error was caught: the database had already aborted the transaction, so it could not commit. To carry on after a failed statement, run it in a call with propagation 'nested'.",
  endedByDatabase: () =>
    'The database rolled back the whole transaction when a statement inside it failed, as MySQL does on a deadlock, and the error was caught. Nothing the transaction wrote was saved, and no later query may run in it. Retry the whole transaction instead, for example with the retry option.',
} satisfies Record<string, (callName: string | undefined) => string>;

export class UnexpectedRollbackError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_UNEXPECTED_ROLLBACK';

  constructor(
    cause: unknown,
    failed: keyof typeof unexpectedRollbackMessages = 'failedCall',
    readonly failedCall?: string,
  ) {
    super(unexpectedRollbackMessages[failed](failedCall), { cause });
  }
}

export class RollbackRequestedError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_ROLLBACK_REQUESTED';

  constructor() {
    super(
      'A call that joined this transaction asked for it to roll back with currentTransaction().setRollbackOnly(), so it could not commit.',
    );
  }
}

export class AmbiguousDataSourceError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_AMBIGUOUS_DATA_SOURCE';

  constructor() {
    super(
      "Several DataSources have transactions enabled and this transaction has not queried any of them yet, so it can't tell which EntityManager you want. Pass the name: currentTransaction('name').manager.",
    );
  }
}

export class TransactionRequiredError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_REQUIRED';

  constructor() {
    super(
      "This call has propagation 'mandatory' but runs outside any transaction. Call it from a transactional method, or use propagation 'required'.",
    );
  }
}

export class HooksFailedError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_HOOKS_FAILED';

  constructor(readonly errors: readonly unknown[]) {
    super(
      `The transaction was committed, but ${errors.length} hook(s) failed after it; see the errors field. Running the whole call again would repeat its writes. To resolve instead, turn rejectOnHookError off and handle these errors in onHookError.`,
      { cause: errors[0] },
    );
  }
}

export class NoScopeError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_NO_SCOPE';

  constructor() {
    super(
      "This hook was registered outside any transactional call, so it would never run. Register it inside runInTransaction() or a @Transactional() method, or pass { withoutTransaction: 'run' } to afterCommit() to run it at once.",
    );
  }
}

export class TransactionNotAllowedError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_NOT_ALLOWED';

  constructor() {
    super(
      "This call has propagation 'never' but runs inside a transaction. Call it outside the transaction, or use propagation 'notSupported' to suspend it.",
    );
  }
}

export class ParallelSavepointError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_PARALLEL_SAVEPOINT';

  constructor() {
    super(
      "Another savepoint is already open in this transaction. Savepoints form a stack on one connection, so parallel 'nested' calls or dataSource.transaction() calls would undo each other's work. Await each one before starting the next, or use propagation 'requiresNew'.",
    );
  }
}

export class SingleConnectionError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_SINGLE_CONNECTION';

  constructor(readonly databaseType: string) {
    super(
      `${databaseType} runs every transaction on one connection, so a new transaction cannot start while an enclosing one is still open on the same DataSource. Use propagation 'nested' (a savepoint) or 'required' instead of 'requiresNew', or start the work after the enclosing transaction ends.`,
    );
  }
}

export class IsolationLevelMismatchError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_ISOLATION_MISMATCH';

  constructor(
    readonly requested: string,
    readonly active: string,
    readonly callName?: string,
  ) {
    const caller = callName ? `${callName}()` : 'This call';
    super(
      `${caller} asks for ${requested} isolation but joins a transaction running at ${active}, and a running transaction cannot change its isolation level. Set ${requested} where the transaction starts, or use propagation 'requiresNew'.`,
    );
  }
}

export class InvalidOptionError extends TransactionalError {
  readonly code = 'TRANSACTIONAL_INVALID_OPTION';

  constructor(
    readonly option: string,
    readonly value: string,
    readonly fix: string,
  ) {
    super(`Invalid ${option} '${value}'. ${fix}`);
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
  | UnfinishedSavepointError
  | StreamLeftOpenError
  | UnexpectedRollbackError
  | RollbackRequestedError
  | AmbiguousDataSourceError
  | TransactionRequiredError
  | HooksFailedError
  | NoScopeError
  | TransactionNotAllowedError
  | ParallelSavepointError
  | SingleConnectionError
  | IsolationLevelMismatchError
  | InvalidOptionError;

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
