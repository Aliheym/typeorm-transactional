---
description: Run code after a TypeORM transaction commits or rolls back, for example to send an email only when the order is saved.
---

# Hooks

A *hook* is a function that runs when a transaction ends. It's the right place for things a rollback can't undo, such as sending an email.

## The email that came too early

When someone orders from our shop, we want to send them a nice email. Let's do it right after we save the order:

::: code-group
<<< @/examples/hooks/orders.ts#too-early{4 ts} [orders.ts]
:::

Now somebody orders the piano, and their card is declined:

```
Email: Your Piano is on its way!
Error: Card declined
```

Oops. The database took the order back, but nobody can take back an email. The customer is waiting for a piano that isn't coming.

We could move the email to the end of the function, but that's not enough. The transaction commits only after the function returns, and the commit itself can fail too.

## Waiting for the commit

What we really want to say is "send this once the order is stored for good". That's `afterCommit`:

::: code-group
<<< @/examples/hooks/orders.ts#after-commit{4 ts} [orders.ts]
:::

The line is in the same place, but it no longer sends anything. It only leaves a note: "when the transaction commits, do this". If the card is declined, there is no commit, and the note is thrown away.

With a keyboard, it all happens in the right order:

```sql
START TRANSACTION
INSERT INTO "order" ...
INSERT INTO "payment" ...
COMMIT
-- Email: Your Keyboard is on its way!
```

You can call `afterCommit` from any function that runs inside the transaction, however deep. There's nothing to pass around.

## All four hooks

There are four moments you can hook into:

::: code-group
<<< @/examples/hooks/orders.ts#all{3-8 ts} [orders.ts]
:::

For the keyboard, this prints:

```
About to commit
Committed
Finished: committed
```

And for the piano:

```
Rolled back: Error: Card declined
Finished: rolledBack
```

`beforeCommit` is special. It runs while the transaction is still open, so its queries are part of it. If it throws, everything rolls back. The other three run when the transaction is already over, so queries in them are saved on their own.

## When a hook fails

Say the email server is down, and our `afterCommit` hook throws. The order is already committed, so there's nothing to roll back. `placeOrder` still succeeds, the other hooks still run, and the error is printed to the console.

You'll probably want it in your own logs instead:

::: code-group
<<< @/examples/hooks/errors.ts#example{2 ts} [data-source.ts]
:::

If the caller has to know about it, set `rejectOnHookError: true`. Then the call rejects with a `HooksFailedError`. Keep in mind that the data *is* saved at that point, so don't simply run the call again.

## Not waiting for a hook

`placeOrder` waits for its hooks before it returns. If the email takes two seconds, so does the order. When you don't want to wait, run the hook in the background:

::: code-group
<<< @/examples/hooks/orders.ts#background{5 ts} [orders.ts]
:::

## Hooks and propagation

Hooks belong to the transaction they were called in:

- In a call that *joins*, they wait for the outer transaction. No email goes out until everything is committed.
- In a `requiresNew` call, they run when that separate transaction ends.
- In a `nested` call, they wait for the outer transaction too. If only the nested part is rolled back, its `afterCommit` hooks are dropped.

Outside any transactional call there is nothing to wait for, so `afterCommit` throws an error. If your function is used in both places, pass `{ withoutTransaction: 'run' }`, and the hook runs at once.

## Summary

| Hook | When it runs | If it throws |
| --- | --- | --- |
| `beforeCommit` | Just before the commit, inside the transaction | Everything rolls back |
| `afterCommit` | After a commit | The error is reported |
| `afterRollback` | After a rollback, with the error | The error is reported |
| `afterCompletion` | After either, with the result | The error is reported |
