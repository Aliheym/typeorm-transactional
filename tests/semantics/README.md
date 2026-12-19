# Semantics matrix

Executable description of what typeorm-transactional does: propagation, commit and
rollback outcomes, isolation, hooks, concurrency and the ways code reaches the database.

The cases run against the published 0.6.0 package (`typeorm-transactional-0.6`), which is
the reference for 1.0. Each case name ends with its intended 1.0 outcome:

- `1.0: same`: 1.0 keeps this behaviour.
- `1.0: change §N: ...`: a deliberate change, described in that section of the 1.0 design doc.
- `1.0: open: ...`: not decided yet.

Cases assert observable behaviour only (rows another connection can see, hook calls, errors),
never transaction ids or timings. Each test file gets its own databases.

## Running

```sh
npm run test:semantics
TEST_STORAGE_DRIVER=CLS_HOOKED npx vitest run --config tests/semantics/vitest.config.mts
```

Needs Node.js >= 22.12 and Postgres on port 5435 (`npm run setup-test-db`).
