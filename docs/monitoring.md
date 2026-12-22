---
description: Log slow transactions and count retries with the diagnostics channels of Node.js.
---

# Monitoring

The library can tell you when a transaction starts, commits, rolls back or runs again. You can use that to log slow transactions, or to count retries.

It uses `node:diagnostics_channel`, which is a part of Node.js. A *channel* is like a radio station: the library sends, and whoever is interested listens. If nobody does, it costs next to nothing.

## Counting retries

In the [Retry](./retry.md) chapter, our customers didn't notice the deadlock. That's great for them, but we would like to know. Let's listen to the `retry` channel:

::: code-group
<<< @/examples/monitoring/retries.ts#example{1 ts} [monitoring.ts]
:::

`subscribe` comes from `node:diagnostics_channel`, and `diagnosticsChannels` from this library. When a transaction is about to run again, we see:

```
Attempt 1 failed QueryFailedError: deadlock detected
```

Import this file once when your app starts, and you're done. No other code has to change.

## Finding slow transactions

A long transaction holds a connection and keeps rows locked, so slow ones are worth finding. We need two moments for this: the start and the end.

::: code-group
<<< @/examples/monitoring/slow.ts#functions{6,11 ts} [monitoring.ts]
:::

Every event has a `transaction` object. All events of one transaction carry the *same* object, so we can use it as a key: we store the time when it starts, and look it up when it's over.

Now we connect the two functions to their channels:

::: code-group
<<< @/examples/monitoring/slow.ts#subscribe{4,5 ts} [monitoring.ts]
:::

A commit takes time, so it has more than one event. That's what `tracingChannel`, also from `node:diagnostics_channel`, is for. `start` comes before the work, and `asyncEnd` when it's finished. The swap that had to wait for the deadlock now shows up:

```
Slow: 1009 ms
```

## All the channels

| Channel | What it tells you |
| --- | --- |
| `begin` | A transaction starts |
| `commit` | A transaction commits |
| `rollback` | A transaction rolls back |
| `savepoint` | A savepoint is created, released or rolled back |
| `retry` | A failed transaction is about to run again |
| `hookError` | A hook failed |

The first four are tracing channels, with `start`, `asyncEnd` and `error` events. The last two are plain channels, so use `subscribe` for them.

The `transaction` object has the name of the DataSource (`dataSource`), the type of the database (`database`), the `isolationLevel`, and `readOnly`.

::: tip No queries, no events
A transaction starts with its first query. If your function never queries the database, there is nothing to report.
:::

## Summary

- Channels let you watch transactions without touching the code that runs them.
- Use `subscribe` for `retry` and `hookError`, and `tracingChannel` for the rest.
