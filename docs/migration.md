---
description: Move an app from typeorm-transactional 0.x to 1.0 in three steps, and keep it working after each one.
---

# Moving from 0.x to 1.0

1.0 has a new API, and a few things behave differently. You don't have to change everything at once, though. In this chapter we'll move an app over in three small steps, and it keeps working after each of them.

1. Change the import. Your code stays the same.
2. Turn off the old behaviour, one switch at a time.
3. Move to the new API.

You can ship after any step, and take the next one when you have time.

::: tip In no hurry?
0.x gets critical and security fixes for 12 months after 1.0 is stable.
:::

## Before you start

- Update to the latest 0.6 first. It warns you about code that will behave differently.
- You need Node.js 22.13 or later, and TypeORM 0.3.10 or later.

## Step 1: Change the import

Install 1.0:

```sh
npm install typeorm-transactional@next
```

Then add `/compat` to every import of the library:

```ts
import { Transactional } from 'typeorm-transactional'; // [!code --]
import { Transactional } from 'typeorm-transactional/compat'; // [!code ++]
```

That's the whole step. `/compat` has the functions you know from 0.x, but runs them on the new core. Here is our shop, still written for 0.x:

::: code-group
<<< @/examples/migration/compat.ts#example{1,2 ts} [orders.ts]
:::

Then search the whole project for `typeorm-transactional`, including tests and shared test helpers. The name also hides in `require()`, `import()`, `jest.mock()` and `jest.requireActual()`. Change it there too: if one file stays on the old path, you get two different APIs in one app.

Do you import from inside the package, such as `typeorm-transactional/dist/...`? That no longer works. Everything `/compat` has comes from `typeorm-transactional/compat`.

### What changes right away

`/compat` keeps most of the old behaviour, but not all of it. Please check these before you ship:

**`NESTED` is really nested now.** In 0.x it did the same as `REQUIRES_NEW`: a separate transaction that stayed even when the outer one failed. Now it's a savepoint, and goes away with the outer transaction. If you relied on the old way, write `REQUIRES_NEW`.

**More queries join the transaction.** In 0.x, some of them slipped out of it without a word. These join now:

- an `EntityManager` you injected or saved earlier
- your own `dataSource.createQueryRunner()`
- `dataSource.transaction()`, which becomes a savepoint
- lazy relations of an entity you loaded before the transaction

That's usually what you wanted all along. If a query must stay outside, put it in a `REQUIRES_NEW` or `NOT_SUPPORTED` call.

**Every `dataSource.transaction()` inside a call needs an `await`.** In 0.x it was a separate transaction, so nobody noticed when you didn't wait for it. Now it's a part of your call, and the call fails if it returns first. The same goes for an event listener that calls it while your transaction is open. Add the `await`, or give that work a transaction of its own:

```ts
void dataSource.transaction((manager) => saveHistory(manager)); // [!code --]
void runInTransaction(() => saveHistory(dataSource.manager), { // [!code ++]
  propagation: Propagation.REQUIRES_NEW, // [!code ++]
}); // [!code ++]
```

**The library no longer calls `dataSource.transaction()`.** 0.x started its transactions with it. If you wrapped that method, to log or to queue transactions, your wrapper doesn't see `@Transactional()` calls anymore. The same goes for tests that spy on it.

**`cls-hooked` is gone.** The library always uses `AsyncLocalStorage`, and `storageDriver` does nothing.

**On SQLite**, `REQUIRES_NEW` and `NOT_SUPPORTED` are rejected inside a transaction, because there is only [one connection](./databases.md#sqlite). A `save()` that nobody waited for may also be rejected when its transaction ends first. Move it into a commit hook, as shown [below](#when-an-event-listener-queries-the-database).

::: warning Your own queue for SQLite
Some apps put `dataSource.transaction()` in a queue, so that transactions don't mix on SQLite. Remove that queue in this step. The library has its own now, and two queues can end up waiting for each other forever.
:::

**On MySQL**, a deadlock that you catch no longer looks like success. The call rejects, because MySQL has already rolled everything back.

**A DataSource that isn't registered** gives you a rejected promise. 0.x threw the error right away.

## Step 2: Turn off the old behaviour

Five more things are different in 1.0. For these, `/compat` keeps the old way, and warns you once when your code depends on it:

```
DeprecationWarning: typeorm-transactional/compat: a call that joined a
transaction failed, its error was caught, and the outer call went on
to commit. ...
```

Each one has a switch. Turn off one, run your tests, fix what breaks, and go on to the next:

::: code-group
<<< @/examples/migration/switches.ts#example{2 ts} [main.ts]
:::

| Switch | Warning | 0.x | 1.0 |
| --- | --- | --- | --- |
| `commitAfterCaughtFailure` | `DEP003`, `WARN001` | You catch an error from an inner call, and the rest is committed | Everything rolls back, and the outer call rejects |
| `backgroundHooks` | `DEP004` | Hooks run after your call has returned | Your call waits for its hooks |
| `ignoreIsolationMismatch` | `DEP005` | A stricter level on an inner call is ignored | The inner call rejects |
| `allowLateWork` | `DEP006` | A query you didn't wait for runs outside the transaction | It's rejected |
| `assumeDefaultDataSource` | `DEP007` | Without a name, the transaction is on `default` | It's on the database you query first |

The full warning codes start with `TYPEORM_TRANSACTIONAL_`.

Let's look at the three that you're most likely to meet.

### When you catch an error

Say an inner call fails, and you catch the error to go on without it. 0.x saved everything, even the half-finished work of the inner call. 1.0 rolls it all back, and tells you.

In most cases, `NESTED` is what you want: only the inner work is undone, and the rest is saved. [Errors and rollback](./errors-and-rollback.md#catching-an-error-inside) shows this with an example.

If you really need the old result, there's an option for it in the new API. Put `noRollbackFor: () => true` on the *inner* call. But be careful: when that function is called on its own, it also commits after an error.

### When a hook is slow

In 0.x, nobody waited for your hooks. Now your call returns when they're done, so a slow hook makes a slow call. If you don't want to wait, you'll be able to say so in step 3: `afterCommit(hook, { background: true })`.

There's a good side to it. An error in a hook used to crash the process if nobody caught it. Now it goes to [`onHookError`](./hooks.md#when-a-hook-fails).

### When an event listener queries the database

Do you emit events inside a transaction? `emit` doesn't wait for its listeners:

```ts
@Transactional()
async placeOrder(item: string) {
  const order = await this.orders.save({ item });
  this.eventEmitter.emit('order.placed', order.id);
}
```

The transaction can end while a listener is still working. With `allowLateWork` off, its next query is rejected. `placeOrder` still succeeds, and often only your log shows the error. Your tests may not notice, so search the project for `emit(`.

It's worth doing even before you turn the switch off. A `save()` that is halfway through when the transaction ends is rejected with either setting, as it was in 0.x.

Emit the event once the order is saved for good:

```ts
this.eventEmitter.emit('order.placed', order.id); // [!code --]
runOnTransactionCommit(() => { // [!code ++]
  this.eventEmitter.emit('order.placed', order.id); // [!code ++]
}); // [!code ++]
```

Now the listener always finds the order, and nobody hears about an order that was rolled back.

## Step 3: Move to the new API

When all five switches are off, your app already behaves like 1.0. What's left is new names. Here's our shop again:

::: code-group
<<< @/examples/migration/after.ts#example{1,7,13 ts} [orders.ts]
:::

You can do this file by file. Old and new calls work together, and join each other's transactions.

::: warning Remove `initializeTransactionalContext` last
Your five switches live in that call. If you remove it while some files still use `/compat`, those files quietly go back to the old behaviour. Keep it until none are left.
:::

| 0.x | 1.0 |
| --- | --- |
| `initializeTransactionalContext()` | not needed, but remove it last |
| `addTransactionalDataSource(dataSource)` | `enableTransactional(dataSource)` |
| `addTransactionalDataSource({ name, dataSource })` | `enableTransactional(dataSource, { name })` |
| `deleteDataSourceByName(name)` | `disableTransactional(dataSource)` |
| `getDataSourceByName(name)` | keep the DataSource in a variable of your own |
| `{ connectionName: 'reporting' }` | `{ dataSource: 'reporting' }` |
| `Propagation.REQUIRES_NEW` | `'requiresNew'` or `Propagation.RequiresNew` |
| `IsolationLevel.READ_COMMITTED` | `'readCommitted'` or `IsolationLevel.ReadCommitted` |
| `runOnTransactionCommit(hook)` | `afterCommit(hook)` |
| `runOnTransactionRollback(hook)` | `afterRollback(hook)` |
| `runOnTransactionComplete(hook)` | `afterCompletion(hook)` |

`runInTransaction`, `wrapInTransaction` and `@Transactional()` keep their names.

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

There's less to set up now. When no file uses `/compat` anymore, remove the call from `main.ts`:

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

## You're done

When nothing imports `typeorm-transactional/compat` anymore, the move is complete. Now you can use what 0.x didn't have: [retry](./retry.md), [`beforeCommit`](./hooks.md#all-four-hooks), [read-only transactions](./isolation.md#only-reading), and [`@Transactional()` on a whole class](./ways-to-start.md#decorating-a-whole-class).

Did something break that isn't on this page? Please [open an issue](https://github.com/Aliheym/typeorm-transactional/issues), so we can add it.
