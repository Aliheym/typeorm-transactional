# Semantics matrix

Executable description of what typeorm-transactional does: propagation, commit and
rollback outcomes, isolation, hooks, concurrency and the ways code reaches the database.

Every case runs against a subject chosen with `TEST_SUBJECT`:

- `0.6` (default): the published 0.6.0 package (`typeorm-transactional-0.6`), the reference.
- `1.0`: the rewrite in `src/`, through `support/subjects/1.0.ts`. While the core is being
  built, `pendingCases` in that adapter lists the cases whose 1.0 behaviour doesn't exist yet.
  They run as expected failures, so a case that starts passing fails the run until it is taken
  off the list.
- `compat`: `typeorm-transactional/compat`, the 0.x API on top of the rewrite, through the same
  adapter as `0.6`. It must meet the 0.6 expectations, except in the cases marked
  `compat: as 1.0`. `compat.test.ts` covers its legacy switches and runs for this subject only.

Cases use the version-neutral `subject` from `support/subject.ts` (1.0 names and camelCase
option values; the 0.6 adapter maps them). Each case name ends with its intended 1.0 outcome:

- `1.0: same`: one expectation for both versions.
- `1.0: change §N: ...`: a deliberate change, described in that section of the 1.0 design doc.
  The case states both expectations with `byVersion` or `forVersion`.
  `change(..., { compat: '1.0' })` marks the changes that `compat` can't undo, such as `NESTED`
  using a savepoint.
- `1.0: added §N`: 1.0 only, skipped on 0.6.
- `1.0: open: ...`: not decided yet; skipped on 1.0.

Cases assert observable behaviour only (rows another connection can see, hook calls, errors),
never transaction ids or timings. Each test file gets its own databases.

Database-specific SQL, connections and error codes live in `support/databases/` behind the
`TestDatabase` interface (`support/database.ts`). `TEST_DATABASE` picks one: `postgres` (default),
`mysql`, `better-sqlite3` or `sqlite` (the `sqlite3` driver, TypeORM 0.3 only).

Each database lists its traits, such as `connectionPool` or `abortsTransactionOnStatementError`.
A case that only makes sense with a trait passes `{ onlyOn: trait }` (or `{ notOn: trait }`) and is
skipped elsewhere, with the condition in its name. On SQLite, for example, every transaction shares one connection, so cases
that need two transactions at once give way to SQLite cases (P23, C20, C21).

`pendingCases` entries can name one database: `O31:mysql` is an expected failure on MySQL only.

The 0.6 subject runs on Postgres and MySQL. On SQLite, 0.6 shares the one connection between
transactions and loses writes, which the 1.0 cases already describe.

## Running

```sh
pnpm test:semantics
TEST_STORAGE_DRIVER=CLS_HOOKED pnpm vitest run --project semantics
TEST_SUBJECT=compat pnpm vitest run --project semantics
TEST_SUBJECT=1.0 TEST_DATABASE=mysql pnpm vitest run --project semantics
TEST_SUBJECT=1.0 TEST_DATABASE=better-sqlite3 pnpm vitest run --project semantics
```

Needs Node.js >= 22.12, Postgres on port 5435 and MySQL 8.4 on port 3307
(`pnpm setup-test-db` starts both). SQLite databases are files in the system temp folder.
