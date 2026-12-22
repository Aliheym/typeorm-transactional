---
description: Every function, decorator, option and type that typeorm-transactional exports.
---

# API

Everything the library exports, in one place. Each entry links to the chapter that explains it with examples.

## Setup

### `enableTransactional(dataSource, options?)`

Turns transactions on for a DataSource. Call it once when your app starts, before or after `dataSource.initialize()`.

It takes all the [shared options](#shared-options), which become the defaults for this DataSource, and two more:

| Option | Default | What it does |
| --- | --- | --- |
| `name` | `'default'` | The name you use to choose this DataSource |
| `implicit` | `true` | With `false`, its queries take part only when you name it. See [Multiple databases](./multiple-databases.md#leaving-a-database-out) |

Calling it again for the same DataSource replaces the options.

### `disableTransactional(dataSource)`

Turns transactions off again. Use it when you're done with a DataSource for good.

## Starting a transaction

All three are explained in [Ways to start a transaction](./ways-to-start.md).

### `runInTransaction(fn, options?)`

Runs `fn` in a transaction, and returns what `fn` returns.

### `wrapInTransaction(fn, options?)`

Returns a new function that runs `fn` in a transaction each time. It keeps the arguments, the result and `this`.

### `@Transactional(options?)`

Runs a method in a transaction. On a class, it does so for all `async` methods written in it. The name of a DataSource, or the DataSource itself, can come first:

```ts
@Transactional()
@Transactional({ isolationLevel: 'serializable' })
@Transactional('reporting')
@Transactional('reporting', { readOnly: true })
```

On a class, there is one more option. `exclude` is a list of method names to leave out.

It works with both kinds of decorators in TypeScript: the older `experimentalDecorators` and the standard ones.

### `@SkipTransactional()`

Leaves a method out when the class has `@Transactional()`.

## Options

### Call options

You can pass these when you start a transaction, together with the shared options below.

| Option | Default | What it does |
| --- | --- | --- |
| `propagation` | `'required'` | What to do when a transaction is already running. See [Propagation](./propagation.md) |
| `dataSource` | the first one queried | The DataSource to use, or its name |

### Shared options

These work in two places: on a single call, and in `enableTransactional` as defaults. The call wins.

| Option | Default | What it does |
| --- | --- | --- |
| `isolationLevel` | the database decides | `'readUncommitted'`, `'readCommitted'`, `'repeatableRead'` or `'serializable'`. See [Isolation](./isolation.md) |
| `readOnly` | `false` | Asks the database to reject changes |
| `replica` | `false` | Together with `readOnly`, runs on a read replica |
| `noRollbackFor` | none | Error classes, or a function, for errors that should still commit. See [Errors and rollback](./errors-and-rollback.md#keeping-the-changes-after-an-error) |
| `retry` | off | How many times to run in total, or an object. See [Retry](./retry.md) |
| `onHookError` | prints the error | Called when a hook fails after the transaction |
| `rejectOnHookError` | `false` | Rejects the call when such a hook fails after a commit |

`retry` as an object has these fields:

| Field | Default | What it does |
| --- | --- | --- |
| `attempts` | required | How many times to run in total |
| `delay` | random, up to 50 ms at first | Milliseconds to wait, or a function that gets the number of the failed try |
| `on` | conflicts only | A function that decides which errors to retry |

If you prefer constants to strings, use `Propagation.RequiresNew` and `IsolationLevel.Serializable`. They have the same values.

## Inside a transaction

### `currentTransaction(dataSource?)`

Returns the running transaction, or `undefined` if there is none.

| Member | What it is |
| --- | --- |
| `isNew` | `true` if this call started the transaction or savepoint, `false` if it joined |
| `manager` | The `EntityManager` of the transaction |
| `setRollbackOnly()` | Rolls back at the end. See [Rolling back without an error](./errors-and-rollback.md#rolling-back-without-an-error) |

If you have several DataSources, pass a name to get the transaction of that one.

## Hooks

They are explained in [Hooks](./hooks.md).

| Function | When the hook runs | What it gets |
| --- | --- | --- |
| `beforeCommit(hook)` | Just before the commit, inside the transaction | nothing |
| `afterCommit(hook, options?)` | After a commit | nothing |
| `afterRollback(hook, options?)` | After a rollback | the error, if there was one |
| `afterCompletion(hook, options?)` | After either | `{ status: 'committed' }`, or `{ status: 'rolledBack', error }` |

After `setRollbackOnly()` there may be no error. Then `error` is `undefined`.

| Option | What it does |
| --- | --- |
| `background: true` | Doesn't wait for the hook |
| `withoutTransaction: 'run'` | Only for `afterCommit`: outside a transactional call, runs the hook at once instead of throwing |

## Errors

### `isTransactionalError(error, code?)`

Checks whether an error comes from this library, and optionally whether it has a certain code. TypeScript then knows its type. All codes are listed in [Error codes](./error-codes.md).

## Monitoring

### `diagnosticsChannels`

The names of the channels: `begin`, `commit`, `rollback`, `savepoint`, `retry` and `hookError`. See [Monitoring](./monitoring.md).

## Other imports

| Import from | What's in it |
| --- | --- |
| `typeorm-transactional/nest` | `TransactionalModule` for [NestJS](./nestjs.md) |
| `typeorm-transactional/testing` | `enableTransactionalTesting` and `disableTransactionalTesting`. See [Testing](./testing.md) |
| `typeorm-transactional/nest/testing` | `TransactionalTestingModule` and `TransactionalTestingHooks` |
| `typeorm-transactional/compat` | The API of 0.x, for apps that are [moving to 1.0](./migration.md) |
