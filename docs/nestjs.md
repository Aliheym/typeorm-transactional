---
description: Use @Transactional() in a NestJS app, so the queries of several services succeed or fail together.
---

# NestJS

In a NestJS app, one request often passes through several services. `@Transactional()` puts all their queries into one transaction, so they succeed or fail together. In this chapter we'll do that with two services: one saves an order, the other charges the card.

You need NestJS 9 to 12 with `@nestjs/typeorm`. Install the library first:

```sh
npm install typeorm-transactional@next
```

## Importing the module

Your app already has a `TypeOrmModule`. Add `TransactionalModule` next to it:

::: code-group
<<< @/examples/nestjs/app.module.ts#example{4 ts} [app.module.ts]
:::

It finds the DataSource that `TypeOrmModule` created and enables transactions for it. There is nothing to add in `main.ts`.

## Making a method transactional

Now let's write `OrdersService`. It saves the order, and then asks `PaymentsService` to charge the card:

::: code-group
<<< @/examples/nestjs/orders.service.ts#example{9 ts} [orders.service.ts]
:::

The constructor is plain NestJS: we inject a repository and another service. The new part is `@Transactional()`. It starts a transaction before the method runs. If the method finishes, the transaction commits. If it throws, everything rolls back.

Now look at the other service:

::: code-group
<<< @/examples/nestjs/payments.service.ts#example{ts} [payments.service.ts]
:::

There is no decorator here, and no sign of a transaction. It doesn't need one: `placeOrder` calls `chargeCard` from inside its transaction, so the payment joins it.

That means a declined card takes the order with it, even though the two live in different services.

::: tip Where do the imports come from?
`TransactionalModule` comes from `typeorm-transactional/nest`. Everything else, including `@Transactional()`, comes from `typeorm-transactional`.
:::

## Using more than one database

So far we had one database. Suppose our shop also keeps its reports in a second one. In `TypeOrmModule`, the second connection gets a `name`. We list that same name in `TransactionalModule`:

::: code-group
<<< @/examples/nestjs/two-databases.ts#module{6-11 ts} [app.module.ts]
:::

The empty braces mean "no special options". The connection without a name is called `default`.

To run a method on the second database, pass its name to the decorator:

::: code-group
<<< @/examples/nestjs/two-databases.ts#service{8 ts} [reports.service.ts]
:::

What if you leave the name out? Then the transaction uses whichever database the method queries first.
