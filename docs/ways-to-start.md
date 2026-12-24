---
description: Run a function in a TypeORM transaction, wrap it so it always gets one, or decorate a method.
---

# Ways to start a transaction

There are three ways to start a transaction: run a function in one, wrap a function so it always gets one, or decorate a method. They all do the same job, so pick the one that fits the code in front of you.

In this chapter we'll place orders in our shop with each of them.

## Running a function

`runInTransaction` takes a function and runs it inside a transaction:

::: code-group
<<< @/examples/starting/functions.ts#run{2 ts} [orders.ts]
:::

We've seen this one before, but there are two new things here. First, `runInTransaction` gives back whatever our function returns, so `order` is the order we saved.

Second, look at where the `console.log` is. It comes after the transaction, not inside it. When we reach that line, the order is stored for good, so it's safe to tell the world about it. If the card is declined, we never get there.

This form is handy when only a part of a function needs a transaction.

## Wrapping a function

Sometimes a function should *always* run in a transaction, whoever calls it. Then we can wrap it once with `wrapInTransaction`:

::: code-group
<<< @/examples/starting/functions.ts#wrap{6 ts} [orders.ts]
:::

`saveOrder` is an ordinary function. `wrapInTransaction` doesn't call it. It returns a new function that takes the same arguments and runs `saveOrder` in a transaction each time:

```ts
await saveOrderSafely('Keyboard', 80);
```

We export only the wrapped one, so nobody can call the other by accident.

## Decorating a method

In a class, `@Transactional()` does the same for a method:

::: code-group
<<< @/examples/starting/orders.service.ts#method{4 ts} [orders.service.ts]
:::

`placeOrder` runs in a transaction. `findOrders` has no decorator, so it runs without one.

## Decorating a whole class

What if nearly every method needs a transaction? Then put the decorator on the class:

::: code-group
<<< @/examples/starting/orders.service.ts#class{1,14 ts} [basket.service.ts]
:::

Now `placeOrder` and `cancelOrder` both run in a transaction, each in its own. `findOrders` only reads, so we opt it out with `@SkipTransactional()`.

::: warning Only `async` methods count
On a class, the decorator covers methods marked `async` that are written in that class. It skips inherited methods, and methods that return a promise without the `async` keyword. NestJS lifecycle hooks, such as `onModuleInit`, are skipped too.
:::

## What joins the transaction?

Whichever way we start it, everything we do with that DataSource inside joins in:

- repositories, and the `EntityManager`
- query builders
- raw SQL with `dataSource.query()`
- TypeORM's own `dataSource.transaction()`, which becomes a smaller transaction inside ours

Now and then you need the `EntityManager` itself, for example to hand it to another library. You can get the one that belongs to the current transaction from `currentTransaction()`:

::: code-group
<<< @/examples/starting/functions.ts#manager{3 ts} [orders.ts]
:::

Outside a transaction, `currentTransaction()` returns `undefined`. That's why there is a `?.` after it.

## Summary

- `runInTransaction` is for a piece of code.
- `wrapInTransaction` is for a function that always needs a transaction.
- `@Transactional()` is for a method, or for a whole class.

So far each example had just one transaction. But what happens when one transactional function calls another? That's the topic of the next chapter, [Propagation](./propagation.md).
