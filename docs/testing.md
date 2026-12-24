---
description: Test transactional TypeORM code without a database, or with a real one to see the rollback work.
---

# Testing

There are two ways to test transactional code: without a database, which is fast, and with a real one, which also shows that the rollback works. In this chapter we'll do both.

The examples use Vitest, but any test runner will do.

## The service we'll test

It saves an order, and sends an email after the commit:

::: code-group
<<< @/examples/testing/orders.service.ts#example{ts} [orders.service.ts]
:::

## Without a database

Let's give the service a fake repository and call `placeOrder`. We get an error:

```
TransactionalNotEnabledError: No DataSource has transactions enabled,
so this call would run without a transaction. ...
```

In an app, that error saves you from a forgotten setup. In this test, we really have no database, and that's fine. We say so with `enableTransactionalTesting`:

::: code-group
<<< @/examples/testing/orders.service.test.ts#example{10 ts} [orders.service.test.ts]
:::

Now `@Transactional()` simply runs the method. Hooks still work: the method succeeded, so the `afterCommit` hook ran, and the email was "sent".

There's no need to mock `typeorm-transactional` itself.

## Checking what waits for the commit

The test above would also pass if we sent the email too early, inside the transaction. To catch that mistake, we can hold the hooks back:

::: code-group
<<< @/examples/testing/manual-hooks.test.ts#example{2,9 ts} [orders.service.test.ts]
:::

With `hooks: 'manual'`, the after hooks don't run until we ask for them. So we can check that there is no email before the commit, and one after it.

To see what happens on a rollback, call `flushRollbackHooks(error)` instead.

## With NestJS

In a NestJS test, import a module instead:

```ts{2}
const app = await Test.createTestingModule({
  imports: [TransactionalTestingModule.forRoot()],
  providers: [
    OrdersService,
    { provide: getRepositoryToken(Order), useValue: fakeOrders },
  ],
}).compile();
```

It comes from `typeorm-transactional/nest/testing`, and it turns testing mode off again when you call `app.close()`.

It takes the same `hooks: 'manual'` option. To run the hooks, get `TransactionalTestingHooks` from the app, and call `flushCommitHooks()` on it.

## With a real database

Fakes can't tell you whether an order really disappears after a rollback. For that, use a real database and the same setup as in your app:

::: code-group
<<< @/examples/testing/database.test.ts#example{8,9 ts} [orders.test.ts]
:::

There is nothing special here, and no testing mode. We call the function, and look at what's left in the table.

`beforeEach` empties the table, so each test starts clean. If your test files run in parallel, give each its own database, or they will delete each other's orders.

## Summary

- `enableTransactionalTesting()` lets transactional code run without a database.
- `hooks: 'manual'` shows what waits for the commit.
- A real database is the only way to test a rollback.
