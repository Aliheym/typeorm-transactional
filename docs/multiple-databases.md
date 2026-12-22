---
description: Use transactions with two or more TypeORM DataSources, and see what a rollback covers.
---

# Multiple databases

A transaction lives in one database. In this chapter we'll see what that means for an app that has two.

Our shop now keeps its sales reports in a separate database. That's a second DataSource, `reporting`, so we enable transactions for it too, and give it a name:

::: code-group
<<< @/examples/databases/data-sources.ts#enable{2 ts} [data-sources.ts]
:::

The first one has no name, so it's called `default`. In NestJS, you do this in the [module](./nestjs.md#using-more-than-one-database).

## Choosing the database

You choose it with the `dataSource` option:

::: code-group
<<< @/examples/databases/orders.ts#named{6 ts} [sales.ts]
:::

`sales` is a repository of the `reporting` DataSource. In a class, pass the name to the decorator:

::: code-group
<<< @/examples/databases/orders.ts#decorator{1 ts} [sales.service.ts]
:::

If you don't choose, the transaction uses the database of the first query. That's why everything in the earlier chapters worked without a name.

## Two databases in one function

It's tempting to save the order and the sale together:

::: code-group
<<< @/examples/databases/orders.ts#mixed{3,4 ts} [orders.ts]
:::

But this fails, and the order is rolled back:

```
CrossDatabaseError: This transaction runs on DataSource 'default' and
cannot also query DataSource 'reporting': a transaction across
databases is not atomic. ...
```

Why not just start a transaction in each? Because they would have to commit one after the other. If the first commit works and the second fails, we have an order without a sale, and no way back. That's the very thing a transaction should protect us from, so the library doesn't pretend it can.

## One after the other

What we can do is choose the order. The customer's order matters most, so it goes first. When it's safely stored, we record the sale:

::: code-group
<<< @/examples/databases/orders.ts#after-commit{4 ts} [orders.ts]
:::

`recordSale` has its own transaction in the other database. If the card is declined, no sale is recorded. If recording the sale fails, we still have the order, and the error goes to [`onHookError`](./hooks.md#when-a-hook-fails), so we can fix the report later.

You can also call `recordSale` directly inside the transaction. Then it commits on its own right away, and stays even if the order is rolled back.

## Leaving a database out

Maybe one database only holds things like logs, and you want to write to it from anywhere, without any transaction. Turn off `implicit` for it:

::: code-group
<<< @/examples/databases/implicit.ts#example{1 ts} [data-sources.ts]
:::

Now its queries don't take part in a transaction, unless you name `reporting` yourself. The mixed function from above works, but the sale is saved at once and won't be rolled back.

## Replacing a DataSource

Two live DataSources can't share a name. If you replace one, for example in tests, destroy the old one first.

A destroyed DataSource stays registered, because you may initialize it again. When you're done with it for good, call `disableTransactional(dataSource)`.

## Summary

- Give each DataSource a name, and use it to choose where a transaction runs.
- One transaction can't cover two databases.
- Do the important work first, and the rest in `afterCommit`.
