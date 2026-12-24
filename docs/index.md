# Introduction

Transactions for your existing TypeORM code, with no transaction object to pass around.

If you already know transactions well, skip to [Without the manager](#without-the-manager).

## What is a transaction?

A *transaction* lets you make several changes to a database as if they were one. Either all of them happen, or none of them do.

To see why that matters, here's a small problem. We run an online shop. When a customer buys something, we need to save the order and charge the card. Let's write that without a transaction first:

<<< @/examples/introduction/problem.ts#place-order

`orders` is a TypeORM repository. We save the order, get it back with its new `id`, and pass that `id` on to `chargeCard`:

<<< @/examples/introduction/problem.ts#charge-card{2}

`chargeCard` saves the payment, unless the price is above 1000. Then our imaginary bank says no, and the function throws.

Now a customer orders a piano for 5000. We call `placeOrder('Piano', 5000)`, and then look at the orders in the database:

```
Error: Card declined
[ Order { id: 1, item: 'Piano' } ]
```

That's a bug! The card was declined, but the order is still there. We're about to ship a piano nobody paid for.

To find out why, let's look at what TypeORM sent to the database:

```sql
START TRANSACTION
INSERT INTO "order" ...
COMMIT                    -- the order is stored for good
```

Interesting! There is a transaction already, because `save` makes one for itself. But it covers only that one `save`. By the time `chargeCard` throws, it's over, and nothing connects the order to its payment.

What we need is one transaction around both steps. It can end in two ways:

- **Commit:** everything went well, so all the changes are kept.
- **Rollback:** something failed, so all the changes are undone.

## With plain TypeORM

Let's try the transactions that come with TypeORM:

<<< @/examples/introduction/plain-typeorm.ts#place-order{2}

`dataSource.transaction()` starts a transaction and hands us a `manager`. Only the queries that go through this `manager` are part of the transaction, so we now save the order with `manager.save()`.

The payment has to go through it too, which means `chargeCard` needs a new parameter:

<<< @/examples/introduction/plain-typeorm.ts#charge-card{2}

This fixes the bug. But we had to change `chargeCard`, a function that worked fine. The same goes for every function it calls, and every function those call. That gets tedious quickly.

And if we forget the `manager` in just one of them? The code still compiles and still runs. That one query simply isn't in the transaction, so a rollback won't undo it.

## Without the manager

Luckily, there is a way to keep the transaction and drop the `manager`. Here is `placeOrder` with `typeorm-transactional`:

<<< @/examples/introduction/solution.ts#example{2}

`runInTransaction` starts a transaction and runs our function inside it. If the function finishes, it commits. If the function throws, it rolls back and passes the error on to us.

Compare the two lines in the middle with our first try. They are exactly the same! `orders` is still a normal repository, and we're using the original `chargeCard`, with no `manager` in sight. Every query that runs inside joins the transaction by itself.

Let's order the piano again:

```
Error: Card declined
[]
```

The card is still declined, but this time no order is left behind.

## Where to go next

- [Getting started](./getting-started.md) sets this up in your own project.
- [NestJS](./nestjs.md) shows the same thing with modules and services.
- [Other frameworks](./other-frameworks.md) has examples for Express, Fastify and Hono.
