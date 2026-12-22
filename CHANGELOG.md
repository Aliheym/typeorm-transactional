# 0.2.0

- Feature: add support for using `DataSource` and `EntityManager` with transactional [#2](https://github.com/Aliheym/typeorm-transactional/issues/2)

# 0.3.0

- Feature: add maximum hook handlers options [#13](https://github.com/Aliheym/typeorm-transactional/issues/13)
- Fix: improve checks to support newest TypeORM versions [#15](https://github.com/Aliheym/typeorm-transactional/issues/9)

# 0.4.0

- Feature: add support for TypeORM custom and extend repositories [#19](https://github.com/Aliheym/typeorm-transactional/issues/19). Thanks this PR [#14](https://github.com/Aliheym/typeorm-transactional/pull/14).
- Chore: keep comments/docs [#17](https://github.com/Aliheym/typeorm-transactional/issues/17). Thanks this PR [#18](https://github.com/Aliheym/typeorm-transactional/pull/18).

# 0.4.1

- Feature: wrapInTransaction infer to the original function. Thanks this PR [#21](https://github.com/Aliheym/typeorm-transactional/pull/21).

# 0.5.0

- Feature: add [Async Local Storage](https://nodejs.org/api/async_hooks.html#class-asynclocalstorage) support ([#39](https://github.com/Aliheym/typeorm-transactional/pull/39)).
- Refactor: remove unnecessary patch ([#29](https://github.com/Aliheym/typeorm-transactional/pull/29)).
- Refactor: improve the tests for all use cases.

# 0.5.1

- Fix: with the `ASYNC_LOCAL_STORAGE` driver (which `AUTO` selects on Node 16+), overlapping work inside one transaction, such as concurrent `REQUIRES_NEW` calls or a sibling running while a `NOT_SUPPORTED` call is in flight, could run outside the transaction ([#63](https://github.com/Aliheym/typeorm-transactional/issues/63)). Thanks [@jasonbarry](https://github.com/jasonbarry) for the fix in [#64](https://github.com/Aliheym/typeorm-transactional/pull/64).
  - With `ASYNC_LOCAL_STORAGE`, calling `set()` on the transactional context outside a transaction now throws, as it already did with `CLS_HOOKED`. Before, the value was silently dropped.
- Fix: the "No data sources defined" error now names `addTransactionalDataSource()` instead of the non-existent `addTransactionalDataSources()`. Thanks [@trulex](https://github.com/trulex) for [#52](https://github.com/Aliheym/typeorm-transactional/pull/52).
- Chore: fix a typo in the `StorageDriver.ASYNC_LOCAL_STORAGE` doc comment. Thanks [@robinkim93](https://github.com/robinkim93) for [#58](https://github.com/Aliheym/typeorm-transactional/pull/58).
- Chore: run CI on pushes and pull requests across Node 18, 20, 22 and 24, TypeORM 0.3.10 and the latest 0.3.x, and both storage drivers ([#65](https://github.com/Aliheym/typeorm-transactional/pull/65), [#68](https://github.com/Aliheym/typeorm-transactional/pull/68)).
- Chore: publish to npm through trusted publishing with provenance, triggered by a GitHub release ([#66](https://github.com/Aliheym/typeorm-transactional/pull/66), [#67](https://github.com/Aliheym/typeorm-transactional/pull/67)).
- Chore: fix a flaky transaction-count test and run the overlapping-transaction tests alongside the other database tests ([#69](https://github.com/Aliheym/typeorm-transactional/pull/69), [#70](https://github.com/Aliheym/typeorm-transactional/pull/70)).
- Chore: update the README: compatibility, common reasons a transaction doesn't roll back, and how `NESTED` currently behaves ([#71](https://github.com/Aliheym/typeorm-transactional/pull/71)).

# 0.5.2

- Fix: publish only the compiled library to npm. Entity globs that reach into `node_modules` no longer load the package's TypeScript tests and fail with "Cannot use import statement outside a module" ([#25](https://github.com/Aliheym/typeorm-transactional/issues/25), [#32](https://github.com/Aliheym/typeorm-transactional/issues/32), [#74](https://github.com/Aliheym/typeorm-transactional/pull/74)).
- Chore: README: a fuller Jest mock ([#50](https://github.com/Aliheym/typeorm-transactional/issues/50)) and how to reuse the registered data source when Nest calls `dataSourceFactory` more than once ([#53](https://github.com/Aliheym/typeorm-transactional/issues/53)) ([#76](https://github.com/Aliheym/typeorm-transactional/pull/76)).
- Chore: publish releases of older lines under a `release-X.Y` npm dist-tag instead of `latest` ([#75](https://github.com/Aliheym/typeorm-transactional/pull/75)).

# 0.6.0

0.6 is a bridge release towards 1.0. See [Upgrading from 0.5 to 0.6](https://github.com/Aliheym/typeorm-transactional/blob/v0.6.1/README.md#upgrading-from-05-to-06).

- Feature: support TypeORM 1.x ([#61](https://github.com/Aliheym/typeorm-transactional/issues/61), [#81](https://github.com/Aliheym/typeorm-transactional/pull/81)).
- Feature: log a `DeprecationWarning` when the `cls-hooked` storage driver is used, including when `storageDriver` isn't set (`TYPEORM_TRANSACTIONAL_DEP001`), and when `Propagation.NESTED` is used, which will use savepoints in 1.0 (`TYPEORM_TRANSACTIONAL_DEP002`, [#54](https://github.com/Aliheym/typeorm-transactional/issues/54)). Behaviour is unchanged ([#79](https://github.com/Aliheym/typeorm-transactional/pull/79)).
- Fix: errors thrown by the library now pass `instanceof TransactionalError`. The ES5 build left them as plain `Error` instances ([#83](https://github.com/Aliheym/typeorm-transactional/pull/83)).
- Chore: **breaking for installs**: require Node.js 18 or later, and declare the peer dependencies as `typeorm` `^0.3.10 || ^1` and `reflect-metadata` `^0.1.12 || ^0.2.0`. npm refuses to install 0.6 next to TypeORM 0.2.x or 0.3.0–0.3.9 ([#82](https://github.com/Aliheym/typeorm-transactional/pull/82)).
- Refactor: compile for ES2022 instead of ES5, with native `async`/`await` and classes ([#83](https://github.com/Aliheym/typeorm-transactional/pull/83)).
- Chore: update dev tooling to TypeScript 5.9, ESLint 9, Prettier 3 and Jest 30, and check in CI that the package can be imported from ESM ([#80](https://github.com/Aliheym/typeorm-transactional/pull/80)).
- Chore: README: upgrading from 0.5, the deprecation warnings and how to silence them, TypeORM 1.x ([#84](https://github.com/Aliheym/typeorm-transactional/pull/84)).

# 0.6.1

- Fix: when a `runOnTransactionCommit`, `runOnTransactionRollback` or `runOnTransactionComplete` hook throws, the hooks registered after it still run. The error is still raised as an uncaught exception ([#113](https://github.com/Aliheym/typeorm-transactional/pull/113)).
- Fix: log a `TYPEORM_TRANSACTIONAL_WARN001` warning when Postgres will roll back a transaction because a failed statement's error was caught. Behaviour is unchanged: the call still resolves ([#115](https://github.com/Aliheym/typeorm-transactional/pull/115)). See [Warning: the transaction will be rolled back](https://github.com/Aliheym/typeorm-transactional/blob/v0.6.1/README.md#warning-the-transaction-will-be-rolled-back).
- Feature: deprecation warnings for two more changes coming in 1.0: `TYPEORM_TRANSACTIONAL_DEP003` when a joined call fails, its error is caught and the transaction still commits, and `TYPEORM_TRANSACTIONAL_DEP004` when a transaction hook is registered ([#114](https://github.com/Aliheym/typeorm-transactional/pull/114)). See [Deprecation warnings](https://github.com/Aliheym/typeorm-transactional/blob/v0.6.1/README.md#deprecation-warnings).

# 1.0.0-rc.1

1.0 is a new version with a new API, written from scratch. See [the docs](https://aliheym.github.io/typeorm-transactional/) and [Moving from 0.x to 1.0](https://aliheym.github.io/typeorm-transactional/migration), which lists what behaves differently.

- Feature: one line of setup, `enableTransactional(dataSource)`. It works on that DataSource only and no longer patches TypeORM's classes ([#53](https://github.com/Aliheym/typeorm-transactional/issues/53), [#51](https://github.com/Aliheym/typeorm-transactional/issues/51), [#88](https://github.com/Aliheym/typeorm-transactional/pull/88)).
- Feature: injected `EntityManager`s, query runners, `dataSource.transaction()` and lazy relations join the transaction too ([#88](https://github.com/Aliheym/typeorm-transactional/pull/88), [#125](https://github.com/Aliheym/typeorm-transactional/pull/125)).
- Feature: `nested` propagation uses a savepoint ([#54](https://github.com/Aliheym/typeorm-transactional/issues/54), [#89](https://github.com/Aliheym/typeorm-transactional/pull/89)).
- Feature: when a call that joined the transaction fails and its error is caught, the transaction rolls back and the outer call rejects with `UnexpectedRollbackError`. The same happens when Postgres or MySQL has already rolled the transaction back ([#89](https://github.com/Aliheym/typeorm-transactional/pull/89), [#102](https://github.com/Aliheym/typeorm-transactional/pull/102), [#116](https://github.com/Aliheym/typeorm-transactional/pull/116)).
- Feature: `beforeCommit`, `afterCommit`, `afterRollback` and `afterCompletion` hooks. The call waits for them, unless you pass `{ background: true }` ([#57](https://github.com/Aliheym/typeorm-transactional/pull/57), [#95](https://github.com/Aliheym/typeorm-transactional/pull/95)).
- Feature: `@Transactional()` on a whole class, and `@SkipTransactional()` to leave a method out ([#5](https://github.com/Aliheym/typeorm-transactional/issues/5), [#98](https://github.com/Aliheym/typeorm-transactional/pull/98)).
- Feature: `noRollbackFor` commits when the errors you choose are thrown ([#59](https://github.com/Aliheym/typeorm-transactional/issues/59)).
- Feature: `readOnly` transactions, optionally on a read replica, and `retry` after a deadlock or serialization failure ([#120](https://github.com/Aliheym/typeorm-transactional/pull/120)).
- Feature: `currentTransaction()` with `isNew`, `manager` and `setRollbackOnly()` ([#101](https://github.com/Aliheym/typeorm-transactional/pull/101)).
- Feature: `TransactionalModule` for NestJS 9 to 12, in `typeorm-transactional/nest` ([#118](https://github.com/Aliheym/typeorm-transactional/pull/118)).
- Feature: test without a database and without mocking the library, with `enableTransactionalTesting()` from `typeorm-transactional/testing` ([#48](https://github.com/Aliheym/typeorm-transactional/issues/48), [#100](https://github.com/Aliheym/typeorm-transactional/pull/100)).
- Feature: error codes with `isTransactionalError()`, and transaction events on Node.js diagnostics channels ([#122](https://github.com/Aliheym/typeorm-transactional/pull/122)).
- Chore: **breaking**: most 0.x names are replaced, and the old ones are gone. [The migration guide](https://aliheym.github.io/typeorm-transactional/migration#step-2-change-the-names) has the full list ([#155](https://github.com/Aliheym/typeorm-transactional/pull/155)).
- Chore: **breaking**: require Node.js 22.13 or later, and remove `cls-hooked`. The library has no dependencies and doesn't need `reflect-metadata` itself.
- Chore: test on Postgres, MySQL and SQLite, with TypeORM 0.3.10 to 1.x, on Node.js and Bun ([#112](https://github.com/Aliheym/typeorm-transactional/pull/112), [#128](https://github.com/Aliheym/typeorm-transactional/pull/128)).
