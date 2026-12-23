---
description: Move an app from typeorm-transactional 0.x to 1.0. Get ready on 0.6, change the names, and check what behaves differently.
---

# Moving from 0.x to 1.0

1.0 has a new API, and a few things behave differently. In this chapter we'll move an app over in three steps:

1. Get ready on 0.6, which warns you about most of the changes.
2. Install 1.0, and change the names.
3. Check what behaves differently.

You can ship the first step on its own. The other two go together.

::: tip In no hurry?
0.x gets critical and security fixes for 12 months after 1.0 is stable.
:::

You need Node.js 22.13 or later, and TypeORM 0.3.10 or later.

## Step 1: Get ready on 0.6

Update to the latest 0.6 first. Your code keeps working as it is. Run your app and your tests, and look for these warnings in the output:

| Warning | What to do |
| --- | --- |
| `DEP001` | `cls-hooked` is gone in 1.0. Pass `storageDriver: StorageDriver.ASYNC_LOCAL_STORAGE` |
| `DEP002` | `NESTED` becomes a savepoint, and goes away with the outer transaction. If that work must stay, write `REQUIRES_NEW` |
| `DEP003` | You catch an error, and the transaction commits anyway. See [below](#when-you-catch-an-error) |
| `DEP004` | You use hooks. In 1.0 your call [waits for them](#when-a-hook-is-slow). Nothing to change yet |
| `WARN001` | A query failed on Postgres, and you caught the error. Your call looks fine, but nothing is saved, even today. Let the error through, or run that query in a `REQUIRES_NEW` call |

The full codes start with `TYPEORM_TRANSACTIONAL_`.

Each `DEP` warning appears only once, even if ten places cause it. So search your code for `NESTED` yourself. To see where a warning comes from, start Node.js with `--trace-deprecation`. Fix that place, and run again until the warning is gone. Only `DEP004` stays, for as long as you use hooks.

### When you catch an error

Say an inner call fails, and you catch the error to go on without it. 0.x saves everything, even the half-finished work of the inner call. 1.0 rolls it all back, and tells you.

What should happen to the inner work?

- **It stands on its own**, like a log entry. Use `REQUIRES_NEW`. It gets its own transaction, so it can't see what the outer one hasn't committed yet.
- **It belongs to the outer work**, like a gift that points to a new order. Leave it for now, and use `nested` in step 2. It undoes only the inner work when that fails. [Errors and rollback](./errors-and-rollback.md#catching-an-error-inside) shows it with an example.

::: warning On SQLite, use `nested`
1.0 rejects `requiresNew` and `notSupported` inside a transaction there, because there is only [one connection](./databases.md#sqlite). So leave `NESTED` as it is, and don't switch to `REQUIRES_NEW`.
:::

### When an event listener queries the database

0.6 doesn't warn you about this one. Do you emit events inside a transaction? `emit` doesn't wait for its listeners:

```ts
@Transactional()
async placeOrder(item: string) {
  const order = await this.orders.save({ item });
  this.eventEmitter.emit('order.placed', order.id);
}
```

The transaction can end while a listener is still working. In 1.0, its next query is rejected then. `placeOrder` still succeeds. The error only shows up in your log, or it stops the process if nothing handles it. Your tests may not notice, so search the project for `emit(`.

Emit the event once the order is saved for good:

```ts
this.eventEmitter.emit('order.placed', order.id); // [!code --]
runOnTransactionCommit(() => { // [!code ++]
  this.eventEmitter.emit('order.placed', order.id); // [!code ++]
}); // [!code ++]
```

Now the listener always finds the order, and nobody hears about an order that was rolled back. The same goes for any other work you start inside a transaction and don't wait for: add an `await`, or move it into a hook.

## Step 2: Change the names

Install 1.0:

```sh
npm install typeorm-transactional@next
```

Here is our shop, written for 0.x:

```ts
initializeTransactionalContext();
addTransactionalDataSource(dataSource);

export async function placeOrder(item: string) {
  await runInTransaction(async () => {
    await logAttempt(item);
    await orders.save({ item });
    runOnTransactionCommit(() =>
      sendEmail(`Your ${item} is on its way!`),
    );
  });
}

async function logAttempt(item: string) {
  await runInTransaction(() => attempts.save({ item }), {
    propagation: Propagation.REQUIRES_NEW,
  });
}
```

And here it is on 1.0:

::: code-group
<<< @/examples/migration/after.ts#example{1,7,13 ts} [orders.ts]
:::

These names changed:

| 0.x | 1.0 |
| --- | --- |
| `initializeTransactionalContext()` | not needed, remove it |
| `addTransactionalDataSource(dataSource)` | `enableTransactional(dataSource)` |
| `addTransactionalDataSource({ name, dataSource })` | `enableTransactional(dataSource, { name })` |
| `deleteDataSourceByName(name)` | `disableTransactional(dataSource)` |
| `getDataSourceByName(name)` | keep the DataSource in a variable of your own |
| `getTransactionalContext()` | [`currentTransaction()`](./api.md), or an `AsyncLocalStorage` of your own for your own values |
| `{ connectionName: 'reporting' }` | `{ dataSource: 'reporting' }` |
| `Propagation.REQUIRES_NEW` | `'requiresNew'` or `Propagation.RequiresNew` |
| `IsolationLevel.READ_COMMITTED` | `'readCommitted'` or `IsolationLevel.ReadCommitted` |
| `runOnTransactionCommit(hook)` | `afterCommit(hook)` |
| `runOnTransactionRollback(hook)` | `afterRollback(hook)` |
| `runOnTransactionComplete(hook)` | `afterCompletion(hook)` |

`runInTransaction`, `wrapInTransaction` and `@Transactional()` keep their names.

TypeScript finds most of the old names for you. Without it, be careful with `Propagation.REQUIRES_NEW` and `IsolationLevel.SERIALIZABLE`: the old constants are `undefined` now, so the call runs with the defaults, and nothing warns you. Search for `Propagation.` and `IsolationLevel.` to be sure.

Then search the whole project for `typeorm-transactional`, including tests and shared test helpers. The name also hides in `require()`, `import()`, `jest.mock()` and `jest.requireActual()`. Do you import from inside the package, such as `typeorm-transactional/dist/...`? That no longer works. Everything comes from `typeorm-transactional`.

`addTransactionalDataSource` gave you the DataSource back. `enableTransactional` returns nothing, so put it on a line of its own:

```ts
return addTransactionalDataSource(new DataSource(options)); // [!code --]
const dataSource = new DataSource(options); // [!code ++]
enableTransactional(dataSource); // [!code ++]
return dataSource; // [!code ++]
```

Watch out for `afterCompletion`. The old hook got the error, or nothing. The new one gets an object with a `status`, and the `error` if there was one:

```ts
runOnTransactionComplete((error) => log(error)); // [!code --]
afterCompletion((result) => log(result.status)); // [!code ++]
```

### In NestJS

There's less to set up now. Remove the call from `main.ts`:

```ts
initializeTransactionalContext(); // [!code --]
const app = await NestFactory.create(AppModule);
```

If your `dataSourceFactory` is only there for this library, remove it too, and import a module instead:

```ts
@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => databaseOptions,
      dataSourceFactory: async (options) => // [!code --]
        addTransactionalDataSource(new DataSource(options)), // [!code --]
    }),
    TransactionalModule.forRoot(), // [!code ++]
  ],
})
export class AppModule {}
```

`TransactionalModule` comes from `typeorm-transactional/nest`. If you have several databases, [list their names](./nestjs.md#using-more-than-one-database). When each of your modules connects its own database, each can have its own `TransactionalModule.forRoot()` with that one name.

Does your factory do more, such as creating the database or adding a plugin? Then keep it, and only take `addTransactionalDataSource` out of it.

### In your tests

You don't need to mock the library anymore. Call `enableTransactionalTesting()` instead, as shown in [Testing](./testing.md#without-a-database).

## Step 3: Check what behaves differently

If you followed the warnings in step 1, the biggest changes are behind you. Please check the rest before you ship.

### When a hook is slow

In 0.x, nobody waited for your hooks. Now your call returns when they're done, so a slow hook makes a slow call. If you don't want to wait, say so: `afterCommit(hook, { background: true })`.

There's a good side to it. An error in a hook used to crash the process if nobody caught it. Now it goes to [`onHookError`](./hooks.md#when-a-hook-fails).

### More queries join the transaction

In 0.x, some of them slipped out of it without a word. These join now:

- an `EntityManager` you injected or saved earlier
- your own `dataSource.createQueryRunner()`
- `dataSource.transaction()`, which becomes a savepoint
- lazy relations of an entity you loaded before the transaction

That's usually what you wanted all along. If a query must stay outside, put it in a `requiresNew` or `notSupported` call.

This also means that every `dataSource.transaction()` inside a call needs an `await`. If your call returns first, it fails. Add the `await`, or give that work a transaction of its own:

```ts
void dataSource.transaction((manager) => saveHistory(manager)); // [!code --]
void runInTransaction(() => saveHistory(dataSource.manager), { // [!code ++]
  propagation: 'requiresNew', // [!code ++]
}); // [!code ++]
```

### Smaller changes

**Isolation levels are checked.** 0.x ignored a stricter level on an inner call. Now that call rejects. Set the level where the transaction starts, or use `requiresNew`. See [Isolation](./isolation.md).

**With several databases**, a call without a name used `default`. Now it uses the database you query first, and rejects if you query a second one. Pass `dataSource` to choose one yourself. See [Multiple databases](./multiple-databases.md).

**The library no longer calls `dataSource.transaction()`.** 0.x started its transactions with it. If you wrapped that method, to log or to queue transactions, your wrapper doesn't see `@Transactional()` calls anymore. The same goes for tests that spy on it.

::: warning Your own queue for SQLite
Some apps put `dataSource.transaction()` in a queue, so that transactions don't mix on SQLite. Remove that queue. The library has its own now, and two queues can end up waiting for each other forever.
:::

**On MySQL**, a deadlock that you catch no longer looks like success. The call rejects, because MySQL has already rolled everything back.

**A DataSource that isn't registered** gives you a rejected promise. 0.x threw the error right away.

## You're done

Now you can use what 0.x didn't have: [retry](./retry.md), [`beforeCommit`](./hooks.md#all-four-hooks), [read-only transactions](./isolation.md#only-reading), and [`@Transactional()` on a whole class](./ways-to-start.md#decorating-a-whole-class).

Did something break that isn't on this page? Please [open an issue](https://github.com/Aliheym/typeorm-transactional/issues), so we can add it.
