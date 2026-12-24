# Typeorm Transactional
[![npm version](http://img.shields.io/npm/v/typeorm-transactional.svg?style=flat)](https://npmjs.org/package/typeorm-transactional "View this project on npm")

> This is the README for 0.6, the current stable version. 1.0 is available as a release candidate: `npm install typeorm-transactional@next`. See [the 1.0 docs](https://aliheym.github.io/typeorm-transactional/) and [how to move from 0.x](https://aliheym.github.io/typeorm-transactional/migration).

A `Transactional` Method Decorator for [typeorm](http://typeorm.io/) that uses [ALS](https://nodejs.org/api/async_context.html#class-asynclocalstorage) or [cls-hooked](https://www.npmjs.com/package/cls-hooked) to handle and propagate transactions between different repositories and service methods.

This project started as a fork of [typeorm-transactional-cls-hooked](https://github.com/odavid/typeorm-transactional-cls-hooked) by Ohad David, reworked for the `DataSource` API of TypeORM 0.3, and is now maintained as a standalone package. Thanks to Ohad and everyone who contributed to the original project.

See [Changelog](CHANGELOG.md)

- [Typeorm Transactional](#typeorm-transactional)
  - [Compatibility](#compatibility)
  - [Upgrading from 0.5 to 0.6](#upgrading-from-05-to-06)
  - [Installation](#installation)
  - [Initialization](#initialization)
  - [Usage](#usage)
  - [Using Transactional Decorator](#using-transactional-decorator)
  - [Data Sources](#data-sources)
  - [Transaction Propagation](#transaction-propagation)
  - [Isolation Levels](#isolation-levels)
  - [Hooks](#hooks)
  - [Unit Test Mocking](#unit-test-mocking)
  - [Troubleshooting: changes are not rolled back](#troubleshooting-changes-are-not-rolled-back)
  - [Deprecation warnings](#deprecation-warnings)
  - [API](#api)
    - [Library Options](#library-options)
    - [Transaction Options](#transaction-options)
    - [Storage Driver](#storage-driver)
    - [initializeTransactionalContext(options): void](#initializetransactionalcontextoptions-void)
    - [addTransactionalDataSource(input): DataSource](#addtransactionaldatasourceinput-datasource)
    - [runInTransaction(fn: Callback, options?: Options): Promise\<...\>](#runintransactionfn-callback-options-options-promise)
    - [wrapInTransaction(fn: Callback, options?: Options): WrappedFunction](#wrapintransactionfn-callback-options-options-wrappedfunction)
    - [runOnTransactionCommit(cb: Callback): void](#runontransactioncommitcb-callback-void)
    - [runOnTransactionRollback(cb: Callback): void](#runontransactionrollbackcb-callback-void)
    - [runOnTransactionComplete(cb: Callback): void](#runontransactioncompletecb-callback-void)

## Compatibility

| typeorm-transactional | TypeORM             | Node.js                     |
| --------------------- | ------------------- | --------------------------- |
| `0.6.x`               | `0.3.10+` and `1.x` | `18+`                       |
| `0.5.x`               | `0.3.x`             | `12+` (tested on `18`–`24`) |

TypeORM `1.x` has its own Node.js requirement (`^20.19 || ^22.13 || >=24.11`). With Nest.js, TypeORM `1.x` is tested with `@nestjs/typeorm` `11`; `@nestjs/typeorm` `9` fails with it.

From `0.6`, the peer dependency range matches what is tested: npm refuses to install it next to TypeORM `0.2.x` or `0.3.0`–`0.3.9`. Upgrade TypeORM first, or stay on `0.5.x`.

## Upgrading from 0.5 to 0.6

`0.6` is a bridge release towards `1.0`. Your code doesn't need to change, but check these before upgrading:

- **Node.js 18 or later.** The library is now compiled for ES2022 and doesn't run on older versions.
- **TypeORM `0.3.10` or later, or `1.x`.** See [Compatibility](#compatibility).
- **New deprecation warnings.** If you never set `storageDriver`, you now get `TYPEORM_TRANSACTIONAL_DEP001` once at startup, and code that uses `Propagation.NESTED` gets `TYPEORM_TRANSACTIONAL_DEP002`. Behaviour doesn't change. If you run Node.js or your tests with `--throw-deprecation`, these warnings throw. See [Deprecation warnings](#deprecation-warnings).
- **`instanceof TransactionalError` now works.** Before `0.6`, errors thrown by the library (for example by `MANDATORY` or `NEVER` propagation) failed `instanceof TransactionalError`. If you worked around that by checking `error.name` or the message, the workaround still works.

## Installation

```shell
## npm
npm install --save typeorm-transactional

## Needed dependencies
npm install --save typeorm reflect-metadata
```

Or

```shell
yarn add typeorm-transactional

## Needed dependencies
yarn add typeorm reflect-metadata
```

> **Note**: You will need to import `reflect-metadata` somewhere in the global place of your app - https://github.com/typeorm/typeorm#installation

## Initialization

In order to use it, you will first need to initialize the transactional context before your application is started

```typescript
import { initializeTransactionalContext, StorageDriver } from 'typeorm-transactional';

initializeTransactionalContext({ storageDriver: StorageDriver.AUTO });
...
app = express()
...
```
---
**IMPORTANT NOTE**

Calling [initializeTransactionalContext](#initialization) must happen BEFORE any application context is initialized!


## Usage

New versions of TypeORM use `DataSource` instead of `Connection`, so most of the API has been changed and the old API has become deprecated.

To be able to use TypeORM entities in transactions, you must first add a DataSource using the `addTransactionalDataSource` function:

```typescript
import { DataSource } from 'typeorm';
import { initializeTransactionalContext, addTransactionalDataSource, StorageDriver } from 'typeorm-transactional';
...
const dataSource = new DataSource({
	  type: 'postgres',
    host: 'localhost',
    port: 5435,
    username: 'postgres',
    password: 'postgres'
});
...

initializeTransactionalContext({ storageDriver: StorageDriver.AUTO });
addTransactionalDataSource(dataSource);

...
```

Example for `Nest.js`:

```typescript
// main.ts

import { NestFactory } from '@nestjs/core';
import { initializeTransactionalContext, StorageDriver } from 'typeorm-transactional';

import { AppModule } from './app';

const bootstrap = async () => {
  initializeTransactionalContext({ storageDriver: StorageDriver.AUTO });

  const app = await NestFactory.create(AppModule, {
    abortOnError: true,
  });

  await app.listen(3000);
};

bootstrap();
```


```typescript
// app.module.ts

import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { addTransactionalDataSource } from 'typeorm-transactional';

@Module({
	imports: [
	   TypeOrmModule.forRootAsync({
	     useFactory() {
	       return {
	         type: 'postgres',
	         host: 'localhost',
	         port: 5435,
	         username: 'postgres',
	         password: 'postgres',
	         synchronize: true,
	         logging: false,
	       };
	     },
	     async dataSourceFactory(options) {
	       if (!options) {
	         throw new Error('Invalid options passed');
	       }

	       return addTransactionalDataSource(new DataSource(options));
	     },
	   }),

	   ...
	 ],
	 providers: [...],
	 exports: [...],
})
class AppModule {}
```

Unlike `typeorm-transactional-cls-hooked`, you do not need to use `BaseRepository`or otherwise define repositories.

You can also use this library with custom TypeORM repositories. You can read more about them [here](https://stackoverflow.com/a/72887316/19150323) and [here](https://orkhan.gitbook.io/typeorm/docs/custom-repository).

**NOTE**:  You can [add](#data-sources) multiple `DataSource` if you need it

**NOTE**: Nest.js can call `dataSourceFactory` more than once, for example when it retries a failed connection or when your tests create several testing modules. Registering the same name twice throws `DataSource with name "default" has already added.` Reuse the data source that is already registered instead ([#53](https://github.com/Aliheym/typeorm-transactional/issues/53)):

```typescript
import { addTransactionalDataSource, getDataSourceByName } from 'typeorm-transactional';

// ...

async dataSourceFactory(options) {
  if (!options) {
    throw new Error('Invalid options passed');
  }

  return getDataSourceByName('default') || addTransactionalDataSource(new DataSource(options));
},
```


## Using Transactional Decorator

- Every service method that needs to be transactional, need to use the `@Transactional()` decorator
- The decorator can take a `connectionName` as argument (by default it is `default`) to specify [the data source ](#data-sources) to be user
- The decorator can take an optional `propagation` as argument to define the [propagation behaviour](#transaction-propagation)
- The decorator can take an optional `isolationLevel` as argument to define the [isolation level](#isolation-levels) (by default it will use your database driver's default isolation level)

```typescript
export class PostService {
  constructor(readonly repository: PostRepository)

  @Transactional() // Will open a transaction if one doesn't already exist
  async createPost(id, message): Promise<Post> {
    const post = this.repository.create({ id, message })
    return this.repository.save(post)
  }
}
```

You can also use `DataSource`/`EntityManager` objects together with repositories in transactions:

```typescript
export class PostService {
  constructor(readonly repository: PostRepository, readonly dataSource: DataSource)

  @Transactional() // Will open a transaction if one doesn't already exist
  async createAndGetPost(id, message): Promise<Post> {
    const post = this.repository.create({ id, message })

    await this.repository.save(post)

    return dataSource.createQueryBuilder(Post, 'p').where('id = :id', id).getOne();
  }
}
```

## Data Sources

In new versions of `TypeORM` the `name` property in `Connection` / `DataSource` is deprecated, so to work conveniently with multiple `DataSource` the function  `addTransactionalDataSource` allows you to specify custom the name:

```typescript
addTransactionalDataSource({
	name: 'second-data-source',
	dataSource: new DataSource(...)
});
```

If you don't specify a name, it defaults to `default`.

Now, you can use this `name` in API by passing the `connectionName` property as options to explicitly define which `Data Source` you want to use:

```typescript
  @Transactional({ connectionName: 'second-data-source' })
  async fn() { ... }
```

OR


```typescript
runInTransaction(() => {
  // ...
}, { connectionName: 'second-data-source' })
```

## Transaction Propagation

The following propagation options can be specified:

- `MANDATORY` - Support a current transaction, throw an exception if none exists.
- `NESTED` - Currently behaves exactly like `REQUIRES_NEW`. See the note below.
- `NEVER` - Execute non-transactionally, throw an exception if a transaction exists.
- `NOT_SUPPORTED` - Execute non-transactionally, suspend the current transaction if one exists.
- `REQUIRED` (default behaviour) - Support a current transaction, create a new one if none exists.
- `REQUIRES_NEW` - Create a new transaction, and suspend the current transaction if one exists.
- `SUPPORTS` - Support a current transaction, execute non-transactionally if none exists.

> ⚠️ **`NESTED` does not use savepoints.** In `0.5.x` and `0.6.x`, `NESTED` always opens a new, independent transaction on a separate connection, just like `REQUIRES_NEW`. The inner transaction commits on its own, so if the outer transaction rolls back afterwards, the inner changes stay in the database ([#54](https://github.com/Aliheym/typeorm-transactional/issues/54)). If you need the inner work to be undone together with the outer transaction, use `REQUIRED` instead.
>
> In `1.0`, `NESTED` will use a savepoint inside the current transaction. From `0.6`, using `NESTED` logs the `TYPEORM_TRANSACTIONAL_DEP002` [deprecation warning](#deprecation-warnings). To keep today's behaviour, use `REQUIRES_NEW`.

## Isolation Levels

The following isolation level options can be specified:

- `READ_UNCOMMITTED` - A constant indicating that dirty reads, non-repeatable reads and phantom reads can occur.
- `READ_COMMITTED` - A constant indicating that dirty reads are prevented; non-repeatable reads and phantom reads can occur.
- `REPEATABLE_READ` - A constant indicating that dirty reads and non-repeatable reads are prevented; phantom reads can occur.
- `SERIALIZABLE` = A constant indicating that dirty reads, non-repeatable reads and phantom reads are prevented.

**NOTE**: If a transaction already exists, the declared `isolationLevel` is only applied when `propagation` is `REQUIRES_NEW` or `NESTED`, because only those start a new transaction. Otherwise it is ignored.

## Hooks

Because you hand over control of the transaction creation to this library, there is no way for you to know whether or not the current transaction was successfully persisted to the database.

To circumvent that, we expose three helper methods that allow you to hook into the transaction lifecycle and take appropriate action after a commit/rollback.

- `runOnTransactionCommit(cb)` takes a callback to be executed after the current transaction was successfully committed
- `runOnTransactionRollback(cb)` takes a callback to be executed after the current transaction rolls back. The callback gets the error that initiated the rollback as a parameter.
- `runOnTransactionComplete(cb)` takes a callback to be executed at the completion of the current transactional context. If there was an error, it gets passed as an argument.

If a hook throws, the hooks registered after it still run, and the error is then raised as an uncaught exception, as before `0.6.1`. Before `0.6.1`, a throwing hook stopped the hooks after it, including `runOnTransactionComplete` hooks.



```typescript
export class PostService {
    constructor(readonly repository: PostRepository, readonly events: EventService) {}

    @Transactional()
    async createPost(id, message): Promise<Post> {
        const post = this.repository.create({ id, message });
        const result = await this.repository.save(post);

        runOnTransactionCommit(() => this.events.emit('post created'));

        return result;
    }
}
```

## Unit Test Mocking
`@Transactional` can be mocked to prevent running any of the transactional code in unit tests.

This can be accomplished in Jest with:

```typescript
jest.mock('typeorm-transactional', () => ({
  Transactional: () => () => ({}),
  initializeTransactionalContext: jest.fn(),
  addTransactionalDataSource: (dataSource: unknown) => dataSource,
  runOnTransactionCommit: jest.fn(),
  runOnTransactionRollback: jest.fn(),
  runOnTransactionComplete: jest.fn(),
}));
```
Mock every function your code imports from `typeorm-transactional`. Anything left out is `undefined` in your tests, and calling it fails ([#50](https://github.com/Aliheym/typeorm-transactional/issues/50)).

Repositories, services, etc. can be mocked as usual.

## Troubleshooting: changes are not rolled back

If `@Transactional()` doesn't roll back your changes, or `runOnTransactionRollback` fires but the data is still in the database, the queries almost always ran on a different connection than the transaction. Turn on TypeORM query logging and check that your queries run between `START TRANSACTION` and `ROLLBACK` on the same connection.

The library makes repositories and the `DataSource` transaction-aware by patching their `manager` property, so it can only help with queries that go through that property at the time they run. These are the common setups where that doesn't happen ([#27](https://github.com/Aliheym/typeorm-transactional/issues/27), [#46](https://github.com/Aliheym/typeorm-transactional/issues/46)):

**Injecting an `EntityManager`, or keeping `dataSource.manager` in a field.** `@InjectEntityManager()` in Nest.js, or code like `this.manager = dataSource.manager` in a constructor, gives you the default, non-transactional manager. Queries made through it never join the current transaction. This changes in `1.0`, where such a manager joins the current transaction too.

```typescript
// ❌ Not part of the transaction
constructor(@InjectEntityManager() private readonly manager: EntityManager) {}

// ❌ Not part of the transaction: the manager is read once, outside any transaction
constructor(private readonly dataSource: DataSource) {
  this.manager = dataSource.manager;
}

// ✅ Use repositories, or read `dataSource.manager` each time you need it
constructor(
  @InjectRepository(Post) private readonly repository: Repository<Post>,
  private readonly dataSource: DataSource,
) {}

@Transactional()
async createPost(message: string) {
  await this.repository.save({ message });
  await this.dataSource.manager.query('...');
}
```

**Registering a different `DataSource` than the one your app uses.** `addTransactionalDataSource` only patches the instance you pass to it. In Nest.js, return the result of `addTransactionalDataSource` from `dataSourceFactory`, as in the [example above](#usage), so the module uses that same instance. Creating and registering a `DataSource` somewhere else while `TypeOrmModule` builds its own leaves the module's repositories unpatched.

**Calling `initializeTransactionalContext` too late.** It must run before your data sources and repositories are created. Repositories created before it runs are not patched.

**Using the wrong `connectionName`.** If you registered a data source under a custom name, pass the same name to `@Transactional({ connectionName })`. Otherwise the transaction is opened on the `default` data source.

**Not awaiting queries.** A query that isn't awaited can run after the transaction has already finished, and then runs outside it. Await every query inside a transactional method.

## Warning: the transaction will be rolled back

On Postgres, a failed statement aborts the whole transaction. If your code catches that error and the transactional call returns normally, the commit at the end is silently turned into a rollback by the database: every change in the transaction is lost, yet the call resolves and `runOnTransactionCommit` hooks still run. This often happens when an insert hits a unique violation and the error is caught:

```typescript
@Transactional()
async createUser(name: string) {
  await this.auditRepository.save({ action: 'create-user', name });

  try {
    await this.userRepository.insert({ name });
  } catch (error) {
    // the audit row above is rolled back too
  }
}
```

From `0.6.1`, the library logs a `TYPEORM_TRANSACTIONAL_WARN001` warning each time this happens. Behaviour doesn't change; in `1.0` the call will reject instead. To fix it, rethrow the error, or run the statement that may fail with `Propagation.REQUIRES_NEW` (or inside `dataSource.manager.transaction()`, which uses a savepoint inside the current transaction) so its failure doesn't abort the outer transaction.

## Deprecation warnings

From `0.6`, the library logs a Node.js `DeprecationWarning` for behaviour that changes in `1.0`. Each warning is logged once per process.

| Code | When | What to do |
| ---- | ---- | ---------- |
| `TYPEORM_TRANSACTIONAL_DEP001` | The `cls-hooked` storage driver is used, including when you don't set `storageDriver` at all. `1.0` removes it. | Pass `{ storageDriver: StorageDriver.ASYNC_LOCAL_STORAGE }` or `{ storageDriver: StorageDriver.AUTO }` to `initializeTransactionalContext()`. |
| `TYPEORM_TRANSACTIONAL_DEP002` | `Propagation.NESTED` is used. In `1.0` it will use a savepoint instead of a new transaction. | Use `Propagation.REQUIRES_NEW` to keep the current behaviour. |
| `TYPEORM_TRANSACTIONAL_DEP003` | A transactional call that joined the current transaction (`REQUIRED`, `SUPPORTS` or `MANDATORY`) failed, the outer call caught the error, and the transaction committed anyway. In `1.0` the failure marks the transaction rollback-only, so it rolls back and the outer call rejects. | Rethrow the error so the transaction rolls back, or run the inner work that may fail with `Propagation.REQUIRES_NEW`. |
| `TYPEORM_TRANSACTIONAL_DEP004` | A hook is registered with `runOnTransactionCommit`, `runOnTransactionRollback` or `runOnTransactionComplete`. Today hooks run after the transactional call has resolved, and async hooks aren't awaited. In `1.0` the call waits for its hooks before resolving, with an option to keep them in the background. | Nothing to change yet. If a hook is slow, or must not delay your response, plan to run it in the background in `1.0`. |

For `DEP001` to `DEP003`, following the advice removes the warning. If you can't change the code yet, or for `DEP004`, you can hide a warning by its code on Node.js `20.11` or later:

```shell
node --disable-warning=TYPEORM_TRANSACTIONAL_DEP001 dist/main.js

# or
NODE_OPTIONS="--disable-warning=TYPEORM_TRANSACTIONAL_DEP002" npm start
```

`--no-deprecation` hides them too, along with every other deprecation warning.

`--disable-warning` doesn't stop `--throw-deprecation` from throwing. If you run with `--throw-deprecation`, follow the advice in the table instead. With it, `DEP003` is thrown just before the commit, so the transaction rolls back and the outer call rejects, as it will in `1.0`, and `DEP004` is thrown by the `runOnTransaction*` call that registers the hook.

## API

### Library Options

```typescript
{
  storageDriver?: StorageDriver,
  maxHookHandlers?: number
}
```
- `storageDriver` - Determines which [underlying mechanism](#storage-driver) (like Async Local Storage or cls-hooked) the library should use for handling and propagating transactions. If you don't set it, it's `StorageDriver.CLS_HOOKED`. We recommend `StorageDriver.AUTO`.
- `maxHookHandlers` - Controls how many hooks (`commit`, `rollback`, `complete`) can be used simultaneously. If you exceed the number of hooks of same type, you get a warning. This is a useful to find possible memory leaks. You can set this options to `0` or `Infinity` to indicate an unlimited number of listeners. By default, it's `10`.

### Transaction Options

```typescript
{
  connectionName?: string;
  isolationLevel?: IsolationLevel;
  propagation?: Propagation;
}
```

- `connectionName`-  DataSource name to use for this transactional context  ([the data sources](#data-sources))
- `isolationLevel`- isolation level for transactional context ([isolation levels](#isolation-levels) )
- `propagation`-  propagation behaviors for nest transactional contexts ([propagation behaviors](#transaction-propagation))

### Storage Driver

Option that determines which underlying mechanism the library should use for handling and propagating transactions.

The possible variants:

- `AUTO` - Automatically selects the appropriate storage mechanism based on the Node.js version, using `AsyncLocalStorage` for Node.js versions 16 and above, and defaulting to `cls-hooked` for earlier versions.
- `CLS_HOOKED` - Utilizes the `cls-hooked` package to provide context storage, supporting both legacy Node.js versions with AsyncWrap for versions below 8.2.1, and using `async_hooks` for later versions.
- `ASYNC_LOCAL_STORAGE` - Uses the built-in `AsyncLocalStorage` feature, available from Node.js version 16 onwards,

> ⚠️ **WARNING:** If you don't set `storageDriver`, the library uses `CLS_HOOKED` for backward compatibility. We recommend `AUTO`, which uses `AsyncLocalStorage` on Node.js 16 and above. `CLS_HOOKED` is deprecated and will be removed in `1.0`; from `0.6`, using it logs the `TYPEORM_TRANSACTIONAL_DEP001` [deprecation warning](#deprecation-warnings).

```typescript
import { StorageDriver } from 'typeorm-transactional'

initializeTransactionalContext({ storageDriver: StorageDriver.AUTO });
```

### initializeTransactionalContext(options): void

Initialize transactional context.

```typescript
initializeTransactionalContext(options?: TypeormTransactionalOptions);
```

Optionally, you can set some [options](#library-options).

### addTransactionalDataSource(input): DataSource

Add TypeORM `DataSource` to transactional context.

```typescript
addTransactionalDataSource(new DataSource(...));

addTransactionalDataSource({ name: 'default', dataSource: new DataSource(...), patch: true });
```

### runInTransaction(fn: Callback, options?: Options): Promise<...>

Run code in transactional context.

```typescript
...

runInTransaction(() => {
	...

	const user = this.usersRepo.update({ id: 1000 }, { state: action });

	...
}, { propagation: Propagation.REQUIRES_NEW });

...
```

### wrapInTransaction(fn: Callback, options?: Options): WrappedFunction

Wrap function in transactional context

```typescript
...

const updateUser = wrapInTransaction(() => {
	...

	const user = this.usersRepo.update({ id: 1000 }, { state: action });

	...
}, { propagation: Propagation.NEVER });

...

await updateUser();

...
```

### runOnTransactionCommit(cb: Callback): void

Takes a callback to be executed after the current transaction was successfully committed

```typescript
  @Transactional()
  async createPost(id, message): Promise<Post> {
      const post = this.repository.create({ id, message });
      const result = await this.repository.save(post);

      runOnTransactionCommit(() => this.events.emit('post created'));

      return result;
  }
```

### runOnTransactionRollback(cb: Callback): void

Takes a callback to be executed after the current transaction rolls back. The callback gets the error that initiated the rollback as a parameter.

```typescript
  @Transactional()
  async createPost(id, message): Promise<Post> {
      const post = this.repository.create({ id, message });
      const result = await this.repository.save(post);

      runOnTransactionRollback((e) => this.events.emit(e));

      return result;
  }
```

### runOnTransactionComplete(cb: Callback): void

Takes a callback to be executed at the completion of the current transactional context. If there was an error, it gets passed as an argument.

```typescript
  @Transactional()
  async createPost(id, message): Promise<Post> {
      const post = this.repository.create({ id, message });
      const result = await this.repository.save(post);

      runOnTransactionComplete((e) => this.events.emit(e ? e : 'post created'));

      return result;
  }
```
