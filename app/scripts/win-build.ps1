$ErrorActionPreference = "Stop"
Set-Location -LiteralPath (Join-Path $PSScriptRoot "..")
npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "renderer build failed" }
node scripts/windows-resources.mjs
if ($LASTEXITCODE -ne 0) { throw "icon build failed" }
$env:GOOS = "windows"
$env:GOARCH = "amd64"
$env:CGO_ENABLED = "0"
go build -ldflags="-H=windowsgui -s -w" -buildvcs=false -trimpath -o dist/Inkstone.exe .
if ($LASTEXITCODE -ne 0) { throw "Windows build failed" }
go vet ./...
if ($LASTEXITCODE -ne 0) { throw "go vet failed" }

