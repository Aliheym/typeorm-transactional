---
description: Use TypeORM transactions in Express, Fastify and Hono, on Node.js or Bun.
---

# Other frameworks

The library doesn't need to know which framework you use. You enable transactions once, as in [Getting started](./getting-started.md), and then call your functions from any route.

Let's put our `placeOrder` function behind an HTTP request in three of them.

## Express

::: code-group
<<< @/examples/frameworks/express.ts#example{6 ts} [app.ts]
:::

The route reads the request, calls `placeOrder`, and sends the response. The transaction starts and ends inside `placeOrder`, so the route doesn't have to know about it.

Look at the order of the last two lines. When we send the response, the transaction is already committed. If the card is declined, `placeOrder` throws, the order is rolled back, and Express answers with an error instead.

This needs Express 5. Express 4 doesn't handle errors from `async` routes by itself.

## Fastify

::: code-group
<<< @/examples/frameworks/fastify.ts#example{7 ts} [app.ts]
:::

## Hono

::: code-group
<<< @/examples/frameworks/hono.ts#example{7 ts} [app.ts]
:::

They all look alike, don't they? It's the same in Koa, in a queue worker, or in a plain script.

::: tip Keep the response outside
Start the transaction in a function that the route calls, not around the whole route. Otherwise you may send "201 Created" before the commit, and the commit can still fail.
:::

## Many requests at once

Each request gets its own transaction. Even when many of them run at the same time, their queries never mix, and you don't need any middleware for that.

## What we test

We run a small real app for each of these, to check that commits and rollbacks work as they should:

| Framework | On Node.js | On Bun |
| --- | --- | --- |
| Express 5 | every change | every change |
| Fastify 5 | every change | every change |
| NestJS 12 | every change | every change |
| Hono, Koa, BullMQ, GraphQL with NestJS | weekly | |
| Elysia | | weekly |

If yours isn't in the table, it will most likely work too. If it doesn't, please [open an issue](https://github.com/Aliheym/typeorm-transactional/issues).

## Bun

The library runs on Bun as well, and there is nothing to set up. We test it there with Postgres. MySQL and SQLite aren't tested on Bun yet.
