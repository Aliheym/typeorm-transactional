---
description: What works differently on Postgres, MySQL and SQLite, and the known limits of typeorm-transactional.
---

# Databases and known limits

Most things work the same on every database. This page lists what doesn't.

## What we test

Every change runs against these, with the oldest and the newest TypeORM we support:

- Postgres
- MySQL 8.4
- SQLite, with `better-sqlite3`, and with `sqlite3` on TypeORM 0.3

CockroachDB and MariaDB have the same rules built in as Postgres and MySQL, but our tests don't run on them. Other SQL databases that TypeORM supports may work, but we haven't tried them.

MongoDB isn't supported, because TypeORM talks to it in a different way.

## At a glance

| | Postgres | MySQL | SQLite |
| --- | --- | --- | --- |
| Default isolation | `readCommitted` | `repeatableRead` | `serializable` |
| `requiresNew` inside a transaction | yes | yes | rejected |
| `nested` | yes | yes | yes |
| `readOnly` | enforced | enforced | not enforced |
| Built-in `retry` check | yes | yes | no |
| After a failed query | the transaction is lost | it goes on, except after a deadlock | it goes on |

On other databases, `readOnly: true` is rejected, and `retry` needs its own `on` function.

## Postgres

After a failed query, Postgres refuses everything else in that transaction. If the query may fail, put it in a `nested` call. See [Catching a database error](./errors-and-rollback.md#catching-a-database-error).

## MySQL

After a deadlock, MySQL rolls back the whole transaction, even if you catch the error. Your call rejects with an `UnexpectedRollbackError`. Use [`retry`](./retry.md) to run it again.

MariaDB does the same when a row changed since your transaction read it. That's its `Record has changed since last read` error, and the library treats it like a deadlock.

If you started several queries in parallel, there's one gap: a query that was already waiting when the deadlock happened may still be saved. Use `await` on queries that change data one by one, and this can't happen.

Some statements, such as `CREATE TABLE`, commit the transaction in MySQL right away. No library can roll them back, so keep them out of transactions.

## SQLite

TypeORM uses a single connection for SQLite. That has a few consequences:

- Transactions run one after another. A second one waits until the first has ended. This includes a plain `dataSource.transaction()`.
- Inside a transaction, don't wait for work that starts its own transaction elsewhere, for example in a queue worker, or in a transactional method that a TypeORM subscriber awaits on commit. Each would wait for the other forever.
- Two DataSources that open the same file don't wait for each other. If both write at the same time, one of them fails with `database is locked`. Use one DataSource per file.
- `requiresNew` and `notSupported` need a second connection, so they're rejected inside a transaction. Use `nested`.
- `readOnly: true` is accepted, but writes still go through.

::: warning Writes outside a transaction
If one part of your app writes *without* a transaction while another part has one open, both use the same connection. That write becomes a part of the open transaction, and disappears if it rolls back. On SQLite, put all your writes in `@Transactional()`, `runInTransaction()` or `dataSource.transaction()`. A transaction you start yourself with `queryRunner.startTransaction()` doesn't wait for its turn.
:::

## Limits on every database

- **One transaction, one database.** See [Multiple databases](./multiple-databases.md#two-databases-in-one-function).
- **Queries inside a transaction run one at a time**, because they share a connection. `Promise.all` works, but it doesn't make them faster.
- **Work you don't wait for** is rejected if it arrives after the transaction has ended.
- **Streams** have to be read before the function returns. See [Streaming](./streaming.md).
- **Two copies of the library** don't know about each other's transactions. You'll see a warning with the code `TYPEORM_TRANSACTIONAL_WARN002`, and the message tells you how to find the extra copy.
