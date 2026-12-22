#!/usr/bin/env bash
set -euo pipefail

reports="$(mktemp -d)"

measure() {
  local report="$reports/$1.json"
  shift
  pnpm vitest run "$@" --coverage --coverage.reporter=json \
    --coverage.reportsDirectory="$(mktemp -d)" --reporter=dot --reporter=blob --outputFile.blob="$report"
}

measure unit --project unit
TEST_LIBRARY=source measure nest --project nest

for database in postgres mysql better-sqlite3; do
  TEST_SUBJECT=1.0 TEST_DATABASE="$database" measure "$database" --project semantics
done
TEST_SUBJECT=compat measure compat --project semantics

pnpm vitest run --merge-reports="$reports" --coverage --reporter=dot
