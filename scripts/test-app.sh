#!/usr/bin/env bash
set -euo pipefail

app="$1"
vitest="${VITEST:-pnpm vitest}"

pnpm pack:app "integration/$app"
pnpm tsc -p "integration/$app/tsconfig.json"
$vitest run --project "$app"
