---
description: Run a TypeORM transaction again after a deadlock or a serialization failure.
---

# Retry

Sometimes a transaction fails although nothing is wrong with your code or your data. It just ran at a bad moment. In that case, the best thing to do is run it again.

## Two customers in each other's way

Our shop lets people swap things. They bring one item back and take another one home:

::: code-group
<<< @/examples/retry/swap.ts#swap{2,3 ts} [swaps.ts]
:::

One customer swaps a keyboard for a piano. At the same moment, another swaps a piano for a keyboard:

```ts
await Promise.all([
  swap('Keyboard', 'Piano'),
  swap('Piano', 'Keyboard'),
]);
```

When a transaction changes a row, it locks it until the end. So the first customer has locked the keyboards and waits for the pianos. The second has locked the pianos and waits for the keyboards. Neither can move!

This is called a *deadlock*. The database notices it, picks one of the two, and stops it:

```
QueryFailedError: deadlock detected
```

The customer it stopped did nothing wrong. And now that the other one is done, the same swap would work.

## Trying again

So let's try again, up to three times:

::: code-group
<<< @/examples/retry/swap.ts#retry{1 ts} [swaps.ts]
:::

Here's what the unlucky swap looks like now:

```sql
START TRANSACTION
UPDATE "product" ...      -- keyboards
UPDATE "product" ...      -- pianos: deadlock detected
ROLLBACK

START TRANSACTION         -- second try
UPDATE "product" ...
UPDATE "product" ...
COMMIT
```

Both customers are happy, and neither of them noticed a thing.

`3` is the total number of tries, including the first. If the last one fails too, you get its error.

## What gets retried?

Only conflicts between transactions: deadlocks, and the `could not serialize access` error we met in [Isolation](./isolation.md#asking-for-more-isolation). A declined card would be declined again, so the library doesn't bother.

It recognizes these conflicts on Postgres, CockroachDB, MySQL and MariaDB. To decide for yourself, pass a function as `on`. It *replaces* the built-in check:

::: code-group
<<< @/examples/retry/custom.ts#example{2 ts} [orders.ts]
:::

::: warning The whole function runs again
A rollback undoes your queries, but nothing else. If the function sends an email, two tries send two emails. Put such things in an [`afterCommit` hook](./hooks.md), which runs once, after the try that worked.
:::

## Waiting between tries

Before each new try, the library waits for a short, random time. It's up to 50 ms at first, and at most one second later on. The randomness helps two transactions not to collide again.

You can set your own delay in milliseconds, or a function that gets the number of the failed try:

::: code-group
<<< @/examples/retry/swap.ts#options{2 ts} [swaps.ts]
:::

## Where to put it

Set `retry` on the function that *starts* the transaction. A call that joins can't start over on its own, because the work before it is part of the same transaction. So `retry` does nothing there, and the same goes for `nested` calls inside a transaction.

To turn it on everywhere, set it once in `enableTransactional(dataSource, { retry: 3 })`. A single function can opt out with `retry: 1`.

## Summary

- Deadlocks happen in healthy apps, and running the transaction again usually solves them.
- `retry: 3` runs it up to three times, but only for conflicts.
- Things a rollback can't undo belong in `afterCommit`.
