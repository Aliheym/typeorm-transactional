#!/usr/bin/env bash
set -euo pipefail

app="$1"
library="$app/node_modules/typeorm-transactional"
packed="$(mktemp -d)"

pnpm pack --pack-destination "$packed"

rm -rf "$library"
mkdir -p "$library"
tar -xzf "$packed"/typeorm-transactional-*.tgz --strip-components=1 -C "$library"
