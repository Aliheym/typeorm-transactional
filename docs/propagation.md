---
description: 'What happens when one transactional function calls another: share the transaction, start a new one, or use a savepoint.'
---

# Propagation

*Propagation* decides what happens when one transactional function calls another. Do they share a transaction, or does each get its own?

Most of the time you want them to share, and that's what happens by default. In this chapter we'll see how sharing works, and then two cases where our shop needs something else.

## Sharing one transaction

Let's make both of our functions transactional:

::: code-group
<<< @/examples/propagation/required.ts#example{2,9 ts} [orders.ts]
:::

`placeOrder` starts a transaction and calls `chargeCard`, which asks for a transaction too. How many do we get? Let's order a keyboard and look at the database:

```sql
START TRANSACTION
INSERT INTO "order" ...
INSERT INTO "payment" ...
COMMIT
```

Just one! `chargeCard` saw that a transaction was already running, and joined it. If the card is declined, the order goes away with it.

And if we call `chargeCard` on its own? Then there is nothing to join, so it starts a transaction itself. The function works in both places, and it doesn't need to know which one it's in.

This is called `required`. It's the default, so you never have to write it.

## Keeping something after a rollback

Now our shop wants to know what people *tried* to buy, even when the payment failed. So we save every attempt first:

```ts
await runInTransaction(async () => {
  await attempts.save({ item });

  const order = await orders.save({ item });
  await chargeCard(order.id, price);
});
```

There's a problem. The attempt is part of the transaction, so a declined card removes it too. We lose exactly the attempts we wanted to see.

The attempt needs a transaction of its own. We ask for one with `requiresNew`:

::: code-group
<<< @/examples/propagation/requires-new.ts#log-attempt{6 ts} [attempts.ts]
:::

`logAttempt` doesn't join a transaction, it always starts a new one. `placeOrder` calls it like any other function:

::: code-group
<<< @/examples/propagation/requires-new.ts#place-order{3 ts} [orders.ts]
:::

Let's try to buy the piano:

```sql
START TRANSACTION
INSERT INTO "attempt" ...
COMMIT                    -- the attempt is stored

START TRANSACTION
INSERT INTO "order" ...
ROLLBACK                  -- the order is gone
```

The order was rolled back, but the attempt was already committed, so it stays.

::: warning Two transactions, two connections
While `logAttempt` runs, `placeOrder` waits, and it may hold a connection of its own. So:

- The new transaction can't see what the outer one hasn't committed yet.
- If it needs a row that the outer one has locked, the two can get stuck waiting for each other.
- SQLite has only one connection, so `requiresNew` inside a transaction is rejected there.
:::

## Undoing only a part

Here's the opposite wish. We'd like to put a small gift in every box. If we run out of gifts, that's a pity, but the customer should still get the order.

For this we use `nested`:

::: code-group
<<< @/examples/propagation/nested.ts#add-gift{8 ts} [gifts.ts]
:::

`addGift` saves the gift, and then finds out there are none left. `placeOrder` catches the error and carries on:

::: code-group
<<< @/examples/propagation/nested.ts#place-order{6-10 ts} [orders.ts]
:::

Here's what happened when we ordered a keyboard:

```sql
START TRANSACTION
INSERT INTO "order" ...
INSERT INTO "payment" ...
SAVEPOINT typeorm_1               -- remember this point
INSERT INTO "gift" ...
ROLLBACK TO SAVEPOINT typeorm_1   -- go back to it
COMMIT                            -- keep the rest
```

A *savepoint* is a bookmark inside a transaction. The database can go back to it without giving up everything before it. So the gift is undone, while the order and the payment are kept.

It's still one transaction, though. If `placeOrder` itself fails later, the gift goes away along with the order.

::: tip `requiresNew` or `nested`?
Ask yourself what should happen when the *outer* function fails. If the inner work must stay, use `requiresNew`. If it should go too, use `nested`.
:::

Nested calls have to run one after another. If you start two of them at once with `Promise.all`, the second is rejected.

## The other four

These are for special cases, so you may never need them.

**`mandatory`** joins a transaction, but refuses to start one. Use it for a function that makes no sense alone, such as charging a card without an order:

<<< @/examples/propagation/others.ts#mandatory{1}

Call it outside a transaction, and it rejects with a `TransactionRequiredError`.

**`never`** is the reverse: it refuses to run inside a transaction. It suits long jobs that would keep a transaction open for too long:

<<< @/examples/propagation/others.ts#never{1}

Call it inside a transaction, and it rejects with a `TransactionNotAllowedError`.

**`supports`** joins a transaction if there is one, and runs without one otherwise:

<<< @/examples/propagation/others.ts#supports{1}

**`notSupported`** steps out of the transaction, does its work, and lets the transaction go on afterwards:

<<< @/examples/propagation/others.ts#not-supported{1}

Anything it saves is stored at once, and stays even if the outer transaction rolls back.

## Summary

| Propagation | Inside a transaction | Outside |
| --- | --- | --- |
| `required` (default) | joins it | starts one |
| `requiresNew` | starts a separate one | starts one |
| `nested` | makes a savepoint in it | starts one |
| `mandatory` | joins it | rejects |
| `supports` | joins it | runs without one |
| `notSupported` | steps out of it | runs without one |
| `never` | rejects | runs without one |

We caught an error from a `nested` call, and all was well. Catching one from a call that *joined* is a different story, and we'll get to it in [Errors and rollback](./errors-and-rollback.md).
