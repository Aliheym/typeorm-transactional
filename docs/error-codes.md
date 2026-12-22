---
description: What each typeorm-transactional error code means, and what to do about it.
---

# Error codes

Every error from this library has a `code`. If you got one, look it up here to see what happened and what to do.

To check for a code, use `isTransactionalError`:

```ts
if (isTransactionalError(error, 'TRANSACTIONAL_UNEXPECTED_ROLLBACK')) {
  console.log(error.cause);
}
```

If your function throws, or a query in it fails and you don't catch it, you get that error as it is. Only two of the errors below stand in for another one, and carry it in `cause`: `TRANSACTIONAL_BEGIN_FAILED` when the transaction can't start, and `TRANSACTIONAL_UNEXPECTED_ROLLBACK` when an error was caught inside.

## Setting up

### `TRANSACTIONAL_NOT_ENABLED`

`TransactionalNotEnabledError`. You started a transaction, but no DataSource has transactions enabled.

Call `enableTransactional(dataSource)` when your app starts, or import `TransactionalModule.forRoot()` in NestJS. In a test without a database, call [`enableTransactionalTesting()`](./testing.md#without-a-database).

### `TRANSACTIONAL_UNKNOWN_DATA_SOURCE`

`UnknownDataSourceError`. You asked for a DataSource by a name that isn't enabled. The message lists the ones that are.

Check the spelling, or enable it with that `name`.

### `TRANSACTIONAL_DATA_SOURCE_NAME_TAKEN`

`DataSourceNameTakenError`. Two live DataSources have the same name.

Give each its own name. If one replaces the other, [destroy the old one first](./multiple-databases.md#replacing-a-datasource).

### `TRANSACTIONAL_UNSUPPORTED_DATA_SOURCE`

`UnsupportedDataSourceError`. The library can't manage transactions for this database, which is MongoDB.

Use the sessions of the MongoDB driver instead.

### `TRANSACTIONAL_INVALID_OPTION`

`InvalidOptionError`. An option has a name or a value that doesn't exist. The message tells you what to write instead.

If you're coming from 0.x: `'REQUIRES_NEW'` is now `'requiresNew'`, and the others changed in the same way. See [Moving from 0.x to 1.0](./migration.md).

## Starting and joining

### `TRANSACTIONAL_BEGIN_FAILED`

`TransactionBeginError`. The database didn't start the transaction. The reason is in `cause`.

Often the database can't be reached, or the DataSource isn't initialized yet.

### `TRANSACTIONAL_REQUIRED`

`TransactionRequiredError`. A function with propagation `mandatory` was called outside a transaction.

Call it from a transactional function, or use [`required`](./propagation.md#sharing-one-transaction).

### `TRANSACTIONAL_NOT_ALLOWED`

`TransactionNotAllowedError`. A function with propagation `never` was called inside a transaction.

Call it outside, or use [`notSupported`](./propagation.md#the-other-four) to step out of the transaction.

### `TRANSACTIONAL_ISOLATION_MISMATCH`

`IsolationLevelMismatchError`. A call asked for a stricter isolation level than the running transaction has.

Set the stricter level on the function that starts the transaction. See [Joining with another level](./isolation.md#joining-with-another-level).

### `TRANSACTIONAL_SINGLE_CONNECTION`

`SingleConnectionError`. On SQLite, a call needed a second connection while a transaction was open. That's what `requiresNew` and `notSupported` do.

SQLite has only one, so use `nested` or `required`, or do the work after the transaction.

## Inside a transaction

### `TRANSACTIONAL_CROSS_DATABASE`

`CrossDatabaseError`. A transaction on one database tried to query another.

Give the second database its own transaction. See [Two databases in one function](./multiple-databases.md#two-databases-in-one-function).

### `TRANSACTIONAL_AMBIGUOUS_DATA_SOURCE`

`AmbiguousDataSourceError`. You asked for `currentTransaction().manager`, but there are several DataSources, and the transaction hasn't queried any of them yet.

Say which one you mean: `currentTransaction('reporting')`.

### `TRANSACTIONAL_PARALLEL_SAVEPOINT`

`ParallelSavepointError`. Two `nested` calls, or two `dataSource.transaction()` calls, ran at the same time in one transaction.

Maybe an `await` is missing. Run them one after another. If they don't depend on each other, `requiresNew` works in parallel.

### `TRANSACTIONAL_ALREADY_FINISHED`

`TransactionAlreadyFinishedError`. A query ran after its transaction had ended. Most likely there's an `await` missing.

Wait for all the work before your function returns. If it should run later on purpose, start it in an `afterCommit` hook.

### `TRANSACTIONAL_OWNERSHIP`

`TransactionOwnershipError`. Your code called `commitTransaction()` or `rollbackTransaction()` on a query runner, and that would end the transaction of the library.

Leave the ending to the library. To undo only a part, use [`nested`](./propagation.md#undoing-only-a-part).

## Ending a transaction

### `TRANSACTIONAL_UNEXPECTED_ROLLBACK`

`UnexpectedRollbackError`. Your function finished without an error, but the transaction had to be rolled back. Usually an error inside it was caught. You'll find it in `cause`.

This one has a chapter of its own: [Errors and rollback](./errors-and-rollback.md#catching-an-error-inside).

### `TRANSACTIONAL_ROLLBACK_REQUESTED`

`RollbackRequestedError`. You'll only see it as the `cause` of the error above. It means that a call that joined the transaction used `setRollbackOnly()`.

### `TRANSACTIONAL_UNFINISHED_SAVEPOINT`

`UnfinishedSavepointError`. Your function returned while a part of its transaction was still open. The transaction was rolled back.

Most likely there's an `await` missing before a `dataSource.transaction()` or a `nested` call. If your function shouldn't wait for that work, run it with [`requiresNew`](./propagation.md).

It also happens when your code calls `startTransaction()` on a query runner and never ends it. Call `commitTransaction()` or `rollbackTransaction()` for each one.

### `TRANSACTIONAL_STREAM_LEFT_OPEN`

`StreamLeftOpenError`. The function returned while a stream still had rows, and nobody was reading them. The transaction was rolled back.

Read the stream before you return. See [Streaming](./streaming.md#reading-it-inside).

## Hooks

### `TRANSACTIONAL_NO_SCOPE`

`NoScopeError`. You registered a hook, such as `afterCommit`, outside any transactional call.

Register it inside one. If the function is used in both places, see [Hooks and propagation](./hooks.md#hooks-and-propagation).

### `TRANSACTIONAL_HOOKS_FAILED`

`HooksFailedError`. The transaction was committed, but a hook failed after it. You only get this error with `rejectOnHookError: true`. All the errors are in `errors`.

The data is saved, so don't run the whole call again.
