---
description: When a TypeORM transaction rolls back, what happens when you catch an error, and how to keep the changes anyway.
---

# Errors and rollback

The basic rule is short: if your function throws, the transaction rolls back, and you get the same error. In this chapter we'll look at what happens when you catch an error, and how to change the rule when it doesn't fit.

## Catching an error inside

Let's go back to the gifts from the [Propagation](./propagation.md) chapter. This time `addGift` has no options, so it joins the transaction of `placeOrder`:

::: code-group
<<< @/examples/errors/caught.ts#example{13-17 ts} [orders.ts]
:::

`addGift` fails, we catch the error, and `placeOrder` finishes normally. So the order is saved, right? Let's see:

```
Never mind the gift
UnexpectedRollbackError: The transaction was rolled back because a
transactional call inside it failed and its error was caught. ...
```

The order is not there. Why so strict?

`addGift` had already saved a gift when it failed. It was half done, and its work sits in the same transaction as the order. The database can't take back only that half, because we never made a savepoint. Keeping everything would store a gift we don't have. So the library rolls it all back, and tells you, rather than letting you believe the order was saved.

There are two good ways out:

- **The gift is optional.** Give `addGift` the propagation `nested`. Then only its own work is undone, and the order is saved.
- **The gift is required.** Don't catch the error. Let it roll everything back.

::: tip Plain functions are different
This rule is about *transactional* calls. If a plain function throws and you catch it, the transaction carries on and commits.
:::

## Catching a database error

There's one more case to know about on Postgres. When a query fails, for example because of a duplicate key, Postgres gives up on the whole transaction. Catching the error in JavaScript doesn't change that, and nothing in the transaction can be saved anymore.

You get the same `UnexpectedRollbackError` here, instead of a call that looks successful. The fix is the same too: put the query that may fail into a `nested` call.

MySQL does something similar after a deadlock. It rolls back the whole transaction, and your call rejects.

## Finding out what went wrong

The original error isn't lost. You'll find it in `cause`:

::: code-group
<<< @/examples/errors/keep.ts#guard{7,9 ts} [orders.ts]
:::

`isTransactionalError` checks whether an error comes from this library. With a code as the second argument, it checks for that exact one. Everything else is not ours to handle, so we throw it again. The output is:

```
Never mind the gift
Rolled back because of: Error: We ran out of gifts
```

## Keeping the changes after an error

Sometimes an error is a normal answer, not a failure. Say we want to keep the order when the card is declined, so the customer can try another card:

::: code-group
<<< @/examples/errors/keep.ts#no-rollback-for{10 ts} [orders.ts]
:::

`noRollbackFor` is a list of error classes. When one of them is thrown, the transaction commits. The caller still gets the error:

```
Error: Please try another card
[ Order { id: 1, item: 'Piano' } ]
```

If a list isn't enough, pass a function. It gets the error, and returns `true` to commit:

```ts
{ noRollbackFor: (error) => error instanceof CardDeclined }
```

## Rolling back without an error

And the reverse: everything went fine, but we don't want to keep it. For example, we'd like to show a customer how the order will look before they buy:

::: code-group
<<< @/examples/errors/keep.ts#preview{4 ts} [orders.ts]
:::

`setRollbackOnly()` marks the transaction, and it rolls back when the function ends. Nothing is thrown. The caller gets the order as usual, and the database stays as it was.

::: warning Call it where the transaction starts
If a function that *joined* the transaction calls `setRollbackOnly()`, the outer function doesn't know about it. So the outer call rejects with an `UnexpectedRollbackError`.
:::

## Summary

| What happened | Result |
| --- | --- |
| Your function throws | Rolls back, and you get the error |
| You catch an error from a call that joined | Rolls back, and you get `UnexpectedRollbackError` |
| You catch an error from a `nested` call | Undoes that call only, then commits |
| The error is in `noRollbackFor` | Commits, and you get the error |
| You call `setRollbackOnly()` | Rolls back, and no error |
