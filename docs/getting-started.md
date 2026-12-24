---
description: Install typeorm-transactional, enable it for a DataSource, and watch your first TypeORM transaction roll back.
---

# Getting started

In this chapter we'll set up the shop from the [Introduction](./index.md) and watch a transaction roll back with our own eyes.

You need Node.js 22.13 or later and TypeORM 0.3.10 or later (1.x works too). If you use NestJS, read [its own page](./nestjs.md) instead.

## Installing

```sh
npm install typeorm-transactional@next
```

## Switching it on

Our shop has two entities, an order and its payment. There is nothing special about them:

::: code-group
<<< @/examples/getting-started/entities.ts{ts} [entities.ts]
:::

Next comes the DataSource. The last line is the only new one:

::: code-group
<<< @/examples/getting-started/data-source.ts{13 ts} [data-source.ts]
:::

`enableTransactional` tells the library to look after this DataSource. Call it once, right where you create the DataSource, and you're done with the setup.

## Writing a transaction

Now the interesting part. We want to save an order and charge the card, and we want both or nothing:

::: code-group
<<< @/examples/getting-started/orders.ts{10 ts} [orders.ts]
:::

Let's walk through it. `orders` and `payments` are normal TypeORM repositories. `placeOrder` wraps its work in `runInTransaction`, so everything that happens inside belongs to one transaction.

That includes `chargeCard`. It's a separate function and doesn't mention transactions at all, but because `placeOrder` calls it from the inside, its query joins in.

## Seeing it roll back

Let's sell two things. The keyboard should go through. The piano costs more than 1000, so its card will be declined:

::: code-group
<<< @/examples/getting-started/main.ts{10 ts} [main.ts]
:::

Run it, and you'll see this:

```
Error: Card declined
[ Order { id: 1, item: 'Keyboard' } ]
```

The first line is the error from `chargeCard`. It came all the way through `runInTransaction` unchanged, so our `catch` works just like it would without a transaction.

The second line shows the orders we have: one keyboard, no piano. But `placeOrder` did save the piano before it charged the card. Where did it go? Here is what the database was asked to do:

```sql
START TRANSACTION
INSERT INTO "order" ...   -- the piano goes in
ROLLBACK                  -- and comes back out
```

The piano was there for a moment, but only inside the transaction. The rollback removed it, and nobody else ever saw it.

## Using the decorator

If you like classes, you can write the same thing with `@Transactional()`:

::: code-group
<<< @/examples/getting-started/orders.service.ts#example{4 ts} [orders.service.ts]
:::

The whole method is now the transaction. When it finishes, it commits. When it throws, it rolls back. Which style you pick is up to you, and you can mix them.

::: warning Don't forget `await`
The transaction ends when your function returns. If you forget to `await` a query, it may arrive after the end, and then it is rejected.
:::

## Summary

We enabled transactions with one line, wrapped our work in `runInTransaction`, and saw a failed payment take its order with it. The functions we called from inside didn't need any changes.
