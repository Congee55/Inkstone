#!/bin/sh
# Synthetic validation only. Optional OpenCode paths must refer to the
# verified official release. No user's credentials or configured vault.
set -eu
cd "$(dirname "$0")/.."
npm ci
npm run test:all
go test ./...
go vet ./...
if [ "${INKSTONE_NATIVE_TESTS:-0}" = 1 ]; then
  CGO_ENABLED=0 node tests/save-native-e2e.mjs
  CGO_ENABLED=0 node tests/sync-native-e2e.mjs
fi
if [ "${INKSTONE_INDEX_BENCH:-0}" = 1 ]; then
  CGO_ENABLED=0 go test -count=1 -v -run '^TestVaultIndex' .
fi
sh scripts/win-build.sh
python3 scripts/release.py

# Optional x64 installer build: NSIS 3.11 amd64-unicode + a 7-Zip extractor.
# Invoke separately after these tests:
# python3 scripts/release.py --require-installer
