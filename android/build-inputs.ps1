# Rebuild the three omitted generated payloads from the preferred sources in this checkout.
[CmdletBinding()]param([Parameter(Mandatory=$true)][string]$Ndk,[Parameter(Mandatory=$true)][string]$LegacySource,[switch]$Offline)
$ErrorActionPreference='Stop'
$root=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$ndkRoot=(Resolve-Path -LiteralPath $Ndk).Path
if((Get-Content -LiteralPath (Join-Path $ndkRoot 'source.properties') -Raw) -notmatch '(?m)^Pkg.Revision\s*=\s*28\.2\.13676358\s*$'){throw 'Android NDK r28c required'}
$cc=Join-Path $ndkRoot 'toolchains\llvm\prebuilt\windows-x86_64\bin\clang.exe'
if(!(Test-Path -LiteralPath $cc -PathType Leaf)){throw 'Windows NDK Clang not found'}
$assets=Join-Path $PSScriptRoot 'android-shell\app\src\main'
$legacy=(Resolve-Path -LiteralPath $LegacySource).Path
$argsPy=@('-X','utf8',(Join-Path $root 'renderer\rebuild.py'),'--legacy-source',$legacy,'--mobile-out',(Join-Path $assets 'assets\index.html'))
if($Offline){$argsPy+='--offline'}
& python @argsPy
if($LASTEXITCODE -ne 0){throw 'Renderer build failed'}
Write-Output 'Verifying native inputs from this checkout, not reproducing the previously signed APK (tag android-v0.1.13).'
$meta=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'source-inputs38.json') -Encoding UTF8 -Raw|ConvertFrom-Json
$restore=@{};foreach($k in @('GOOS','GOARCH','CGO_ENABLED','CC','GOPROXY')){$restore[$k]=[Environment]::GetEnvironmentVariable($k,'Process')}
Push-Location -LiteralPath (Join-Path $root 'sync-adapters')
try{
 if($Offline){$env:GOPROXY='off'}
 $env:GOOS='android';$env:CGO_ENABLED='1'
 foreach($a in @(@('arm64','arm64-v8a','aarch64-linux-android26'),@('amd64','x86_64','x86_64-linux-android26'))){
  $env:GOARCH=$a[0];$cc=$cc.Replace('\','/');$llvm=(Split-Path (Split-Path $cc)).Replace('\','/');$env:CC='"'+$cc+'" --target='+$a[2]+' "--sysroot='+$llvm+'/sysroot" "-resource-dir='+$llvm+'/lib/clang/19"';$binDir=Join-Path $assets ('jniLibs\'+$a[1]);[void][IO.Directory]::CreateDirectory($binDir)
  # Keep the non-executable Go ELF build note independent of the maintainer's absolute compiler path.
  # The complete file (not a normalized image) must still match the reviewed SHA-256 below.
  $buildId=$meta.goLinkBuildIds.PSObject.Properties[$a[1]].Value
  if($buildId -cnotmatch '^[-_a-zA-Z0-9]{20}(/[-_a-zA-Z0-9]{20}){3}$'){throw 'Unrecognized Go link build identity'}
  & go build -buildvcs=false -trimpath -buildmode=pie -ldflags "-s -w -buildid=$buildId -extldflags=-Wl,-z,max-page-size=16384" -o (Join-Path $binDir 'libinkworker.so') ./cmd/inkworker
  if($LASTEXITCODE -ne 0){throw 'Worker build failed'}
 }
}finally{Pop-Location;foreach($k in $restore.Keys){[Environment]::SetEnvironmentVariable($k,$restore[$k],'Process')}}
foreach($v in $meta.generatedInputs.PSObject.Properties){
 $file=Join-Path (Join-Path $PSScriptRoot 'android-shell') $v.Name
 if((Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash -ine $v.Value){throw ('Generated file differs from reviewed hash: '+$v.Name)}
 Write-Output ($v.Name+' '+$v.Value)
}
