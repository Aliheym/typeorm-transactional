---
description: Stream the rows of a TypeORM query inside a transaction, and read them before it ends.
---

# Streaming

A *stream* gives you the rows of a query one by one, so you don't need to hold them all in memory. It works in a transaction too, with one rule: read the stream before the transaction ends.

## A stream that ends too soon

Our shop has done well, and there are millions of orders now. We'd like to export them. TypeORM can stream the result of a query builder:

::: code-group
<<< @/examples/streaming/export.ts#rows{2 ts} [export.ts]
:::

On Postgres, this needs the `pg-query-stream` package.

Now let's open the stream in a transaction, and return it to whoever wants to read it:

::: code-group
<<< @/examples/streaming/export.ts#returned{2 ts} [export.ts]
:::

That fails:

```
StreamLeftOpenError: A query stream on DataSource 'default' had no
reader left before it ended: it was never read, or its destination
went away. ...
```

The rows aren't in the stream yet. They arrive from the database while somebody reads. But our function returned, so the transaction has to end, and the connection goes back to the others. There's nowhere left to read from.

## Reading it inside

So we turn it around. Instead of giving the stream out, we take the destination in:

::: code-group
<<< @/examples/streaming/export.ts#export{5 ts} [export.ts]
:::

`pipeline` comes from `node:stream/promises`. It passes the rows through `toLines` into the destination, and its promise resolves when the last row is written. We `await` it, so the transaction stays open exactly as long as it's needed.

`toLines` turns each row into a line of text:

::: code-group
<<< @/examples/streaming/export.ts#lines{2 ts} [export.ts]
:::

The destination can be a file, or the response of an HTTP request:

::: code-group
<<< @/examples/streaming/export.ts#call{2 ts} [export.ts]
:::

What if the customer closes the browser half way? `pipeline` notices, stops the query, and throws. The transaction rolls back, and the connection is free again.

::: tip Prefer `pipeline()` to `.pipe()`
With `.pipe()`, errors don't travel from one stream to the other, and there is nothing to `await`. If a customer leaves in the middle, the transaction may stay open and keep its connection.
:::

## Returning a stream anyway

Sometimes a framework wants you to return the stream. Then the query can't be part of a transaction. If your function may be called inside one, step out of it with `notSupported`:

::: code-group
<<< @/examples/streaming/export.ts#not-supported{3 ts} [export.ts]
:::

The stream gets its own connection, so it lives on after your function returns. It won't see changes that the transaction hasn't committed yet.

::: warning Somebody has to read it
If nobody ever reads the stream, its connection is never given back. TypeORM works like this without transactions too. Whoever gets the stream should read it with `pipeline()`, which also cleans up when the reader goes away.
:::

## Keep it short

A transaction holds its connection until the last row is read. If the reader is slow, that can take a while, and other requests may have to wait for a free connection. For big exports, a separate DataSource with its own small pool is a good idea.

## Summary

- Read the stream inside the transaction, and `await` the end.
- `pipeline()` does both, and cleans up when something goes wrong.
- To return a stream, use `notSupported`.
