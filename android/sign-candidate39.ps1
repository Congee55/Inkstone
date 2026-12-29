# Run interactively on the publisher's own computer. Never pass passwords as arguments or environment variables.
[CmdletBinding()]param([string]$Apk=(Join-Path $PSScriptRoot 'Inkstone-Android-0.1.14-unsigned.apk'),[string]$BuildTools,[string]$KeyStore,[string]$Alias)
$ErrorActionPreference='Stop'
if(!$BuildTools){$candidates=@((Join-Path $env:LOCALAPPDATA 'InkstoneReleaseBuild\0.1.12\tools-ready\sdk\build-tools\35.0.0'))
 if($env:ANDROID_HOME){$candidates+=(Join-Path $env:ANDROID_HOME 'build-tools\35.0.0')}
 $BuildTools=$candidates|Where-Object {Test-Path -LiteralPath (Join-Path $_ 'apksigner.bat')}|Select-Object -First 1
 if(!$BuildTools){$BuildTools=Read-Host 'Android SDK build-tools 35.0.0 directory'}}
$bt=(Resolve-Path -LiteralPath $BuildTools).Path;$inputFile=(Resolve-Path -LiteralPath $Apk).Path
$pin='97581ad0245aab289d954c22212df08d12486af188ef7dc8f727d979909cc0e7'
$sum=Join-Path (Split-Path -LiteralPath $inputFile) 'unsigned.sha256';if(!(Test-Path -LiteralPath $sum) -or (Get-FileHash -LiteralPath $inputFile).Hash -ine (Get-Content -LiteralPath $sum -Raw).Trim()){throw 'Unsigned candidate differs from handoff checksum.'}
$out=Join-Path (Split-Path -LiteralPath $inputFile) 'Inkstone-Android-0.1.14-signed.apk';if(Test-Path -LiteralPath $out){throw 'Output exists; refusing to replace it.'}
if(!$KeyStore){$KeyStore=Read-Host 'Path to original Inkstone publisher keystore (local only)'}
if(!$Alias){$Alias=Read-Host 'Publisher key alias'}
$tmp=$out+'.'+[guid]::NewGuid()+'.tmp.apk'
& "$bt\zipalign.exe" -c -P 16 4 $inputFile;if($LASTEXITCODE){throw 'Alignment not verified.'}
Write-Host 'Enter passwords only at the Android apksigner prompts. Do not paste them into chat.'
& "$bt\apksigner.bat" sign --ks $KeyStore --ks-key-alias $Alias --v4-signing-enabled false --out $tmp $inputFile
if($LASTEXITCODE){throw 'No verified release output.'}
$v=& "$bt\apksigner.bat" verify --verbose --print-certs $tmp;if($LASTEXITCODE){throw 'Signature verification failed; temporary output is not approved.'}
$certs=@($v | Select-String '^Signer #\d+ certificate SHA-256 digest:\s*([a-fA-F0-9]{64})\s*$')
if($certs.Count -ne 1 -or $certs[0].Matches[0].Groups[1].Value -ine $pin){throw 'Publisher certificate mismatch. Do not install the temporary file.'}
Move-Item -LiteralPath $tmp -Destination $out
Get-FileHash -LiteralPath $out
