#!/usr/bin/env bash
set -euo pipefail

tarball="$1"
typescript_versions=('5.0' '5.4' '5.9' '6.0' 'latest')
type_tests="$(cd "$(dirname "$0")/../tests/types" && pwd)"

app="$(mktemp -d)"
cp "$type_tests"/* "$app"
cd "$app"
cp decorators.ts decorators.mts

compilers=()
for version in "${typescript_versions[@]}"; do
  compilers+=("typescript-$version@npm:typescript@$version")
done

npm init -y >/dev/null
# NestJS 12 is ESM-only, which TypeScript older than 5.8 can't import from CommonJS files.
npm install --no-audit --no-fund --loglevel=error "$tarball" "${compilers[@]}" \
  typeorm@^0.3 @types/node@^22 @nestjs/common@^11 @nestjs/core@^11 @nestjs/typeorm@^11 \
  reflect-metadata rxjs

configs_for() {
  echo nodenext bundler standard-decorators
  # TypeScript 6 deprecates this module resolution and 7 removes it.
  if [[ "$1" == 5.* ]]; then echo commonjs; fi
}

# Other packages may use newer syntax than an old TypeScript reads, so only the library and the tests count.
relevant_errors() {
  grep -E '^(node_modules/typeorm-transactional/.*|[^/]*)error TS' || true
}

compile() {
  local output errors
  if output="$(node "node_modules/typescript-$1/bin/tsc" --pretty false -p "tsconfig.$2.json")"; then
    return
  fi

  if ! grep -q 'error TS' <<<"$output"; then
    echo "$output"
    return 1
  fi

  errors="$(relevant_errors <<<"$output")"
  if [[ -n "$errors" ]]; then
    echo "$errors"
    return 1
  fi
}

check_version() {
  local failed=0
  for config in $(configs_for "$1"); do
    if compile "$1" "$config"; then
      echo "ok: TypeScript $1, $config"
    else
      echo "FAIL: TypeScript $1, $config"
      failed=1
    fi
  done

  return "$failed"
}

declare -A checks
for version in "${typescript_versions[@]}"; do
  check_version "$version" >"$version.log" 2>&1 &
  checks[$version]=$!
done

failed=0
for version in "${typescript_versions[@]}"; do
  wait "${checks[$version]}" || failed=1
  cat "$version.log"
done

exit "$failed"
