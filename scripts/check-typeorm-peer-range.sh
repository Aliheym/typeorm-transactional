#!/usr/bin/env bash
set -euo pipefail

tarball="$1"
supported_versions=('0.3.10' '^1')
unsupported_versions=('0.2.45' '0.3.9')

resolve_next_to() {
  local app
  app="$(mktemp -d)"
  cd "$app"
  npm init -y >/dev/null
  npm install --package-lock-only --no-audit --no-fund "$tarball" "typeorm@$1" reflect-metadata 2>&1
}

fail() {
  echo "$output"
  echo "FAIL: typeorm@$version $1"
  exit 1
}

for version in "${supported_versions[@]}"; do
  output="$(resolve_next_to "$version")" || fail "should install next to typeorm-transactional"
  echo "ok: typeorm@$version installs"
done

for version in "${unsupported_versions[@]}"; do
  output="$(resolve_next_to "$version")" || true
  grep -q ERESOLVE <<<"$output" || fail "should be rejected by the peer dependency range"
  echo "ok: typeorm@$version is rejected"
done
