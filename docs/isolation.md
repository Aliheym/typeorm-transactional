---
description: Choose an isolation level for a TypeORM transaction, or make it read-only, with an example of selling the same piano twice.
---

# Isolation and read-only

*Isolation* decides how much a transaction notices of other transactions running at the same time.

One transaction alone never has this problem. But a shop has many customers, and sometimes two of them click "Buy" at the same moment.

## Selling the same piano twice

We have one piano left. To sell it, we check the stock, save the order, and lower the stock by one:

::: code-group
<<< @/examples/isolation/pianos.ts#sell{2,3 ts} [products.ts]
:::

It looks right. We check the stock first, and it all happens in a transaction. Now let two customers buy the piano at once:

```ts
await Promise.all([sell('Piano'), sell('Piano')]);
```

Here is what we find in the database:

```
[ Order { id: 1, item: 'Piano' }, Order { id: 2, item: 'Piano' } ]
[ Product { id: 1, name: 'Piano', stock: 0 } ]
```

Oh no. We sold one piano to two people!

Both transactions read the stock before either of them changed it. Each saw `1`, and each decided it was fine to sell. The transactions did their job, all or nothing, but nobody told them about each other.

## Asking for more isolation

We can ask the database to be stricter with the `isolationLevel` option:

::: code-group
<<< @/examples/isolation/pianos.ts#serializable{2 ts} [products.ts]
:::

`serializable` is the strictest level. The result must be the same as if the transactions had run one after another. Let's sell the piano twice again. One customer gets it, and the other call fails:

```
QueryFailedError: could not serialize access due to concurrent update
```

The database noticed that the second transaction made its decision on old data, and stopped it. We have one order for one piano.

That message isn't something to show a customer, though. The usual answer is to try again, and the library can do it for us:

::: code-group
<<< @/examples/isolation/pianos.ts#retry{3 ts} [products.ts]
:::

`retry: 3` means "run it up to three times in total". On its second try, the unlucky call reads the stock again, sees `0`, and fails with our own `Sold out` error. Much better.

## The four levels

From the loosest to the strictest:

| Level | What it means |
| --- | --- |
| `readUncommitted` | May see changes that others haven't committed yet |
| `readCommitted` | Sees only committed changes, but reading twice can give two answers |
| `repeatableRead` | Reading the same rows again gives the same answer |
| `serializable` | Works as if transactions ran one at a time |

If you don't choose, your database does. Postgres uses `readCommitted`, MySQL uses `repeatableRead`, and SQLite and CockroachDB use `serializable`.

Databases differ in the details, so check the manual of yours before you rely on a level. The example above ran on Postgres.

To change the level for all transactions, set it where you enable them:

::: code-group
<<< @/examples/isolation/defaults.ts#example{ts} [data-source.ts]
:::

TypeORM 1.x also has an `isolationLevel` option on the DataSource itself. It works here too, and a level set as above, or on a call, wins over it.

## Joining with another level

A transaction gets its level when it starts, and keeps it until the end. So what if a `readCommitted` transaction calls our `sellSafely`, which asks for `serializable`?

It can't have it, and the library won't pretend that it does. The call is rejected:

```
IsolationLevelMismatchError: This call asks for serializable isolation
but joins a transaction running at readCommitted, ...
```

To fix it, set the stricter level on the outer function. The other way around is fine: a call that asks for *less* than the transaction already has just joins.

## Only reading

Reports read a lot and change nothing. We can say so with `readOnly`:

::: code-group
<<< @/examples/isolation/report.ts#report{1 ts} [reports.ts]
:::

Here the two options work together. `repeatableRead` makes both counts describe the same moment, even if someone places an order between them. `readOnly` makes sure we don't change anything by accident. If we try to save an order in there, Postgres stops us:

```
QueryFailedError: cannot execute INSERT in a read-only transaction
```

::: warning Where it doesn't apply
SQLite doesn't enforce `readOnly`. And a `readOnly` call that joins a normal transaction can still write, because that transaction was started for writing.
:::

If your DataSource has read replicas, add `replica: true` next to `readOnly: true` to run the transaction on one of them.

## Summary

- Two transactions can both be correct and still sell the same piano twice.
- A stricter `isolationLevel` lets the database catch that, and `retry` gives the loser another go.
- `readOnly` protects code that should only look.
