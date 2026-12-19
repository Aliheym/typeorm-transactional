# Semantics matrix

Executable description of what typeorm-transactional does: propagation, commit and
rollback outcomes, isolation, hooks, concurrency and the ways code reaches the database.

Every case runs against a subject chosen with `TEST_SUBJECT`:

- `0.6` (default): the published 0.6.0 package (`typeorm-transactional-0.6`), the reference.
- `1.0`: the rewrite in `src/`, through `support/subjects/1.0.ts`. While the core is being
  built, `pendingCases` in that adapter lists the cases whose 1.0 behaviour doesn't exist yet.
  They run as expected failures, so a case that starts passing fails the run until it is taken
  off the list.

Cases use the version-neutral `subject` from `support/subject.ts` (1.0 names and camelCase
option values; the 0.6 adapter maps them). Each case name ends with its intended 1.0 outcome:

- `1.0: same`: one expectation for both versions.
- `1.0: change §N: ...`: a deliberate change, described in that section of the 1.0 design doc.
  The case states both expectations with `byVersion` or `forVersion`.
- `1.0: added §N`: 1.0 only, skipped on 0.6.
- `1.0: open: ...`: not decided yet; skipped on 1.0.

Cases assert observable behaviour only (rows another connection can see, hook calls, errors),
never transaction ids or timings. Each test file gets its own databases.

Database-specific SQL, connections and error codes live in `support/databases/` behind the
`TestDatabase` interface (`support/database.ts`). Postgres is the only one today; adding MySQL
or SQLite means adding one file there, not changing cases.

## Running

```sh
pnpm test:semantics
TEST_STORAGE_DRIVER=CLS_HOOKED pnpm vitest run --project semantics
TEST_SUBJECT=1.0 pnpm vitest run --project semantics
```

Needs Node.js >= 22.12 and Postgres on port 5435 (`pnpm setup-test-db`).
