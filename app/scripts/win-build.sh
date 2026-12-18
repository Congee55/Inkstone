#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
# This build must not accidentally receive build tags or options from a user-wide
# Go configuration. The Windows source set exists only for the pure Go loader.
case "${GOFLAGS:-}" in *native_webview2loader*) echo 'The SDK loader is not part of Inkstone.' >&2; exit 1;; esac
export GOTOOLCHAIN=local
npm run build
node scripts/windows-resources.mjs
export GOOS=windows GOARCH=amd64 CGO_ENABLED=0
go build -ldflags="-H=windowsgui -s -w" -buildvcs=false -trimpath -o dist/Inkstone.exe .
go vet ./...

