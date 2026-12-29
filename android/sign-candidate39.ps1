# Run interactively on the publisher's own computer. Never pass passwords as arguments or environment variables.
[CmdletBinding()]param([string]$Apk=(Join-Path $PSScriptRoot 'Inkstone-Android-0.1.14-unsigned.apk'),[string]$BuildTools,[string]$KeyStore,[string]$Alias)
$ErrorActionPreference='Stop'
if(!$env:JAVA_HOME){throw 'Select a complete JDK 21 by setting JAVA_HOME first. No signing attempted.'}
$java=Join-Path $env:JAVA_HOME 'bin/java.exe'
if(!$BuildTools -and $env:ANDROID_HOME){$BuildTools=Join-Path $env:ANDROID_HOME 'build-tools\35.0.0'}
if(!$BuildTools){throw 'Specify -BuildTools or ANDROID_HOME for official Android SDK Build Tools 35.0.0.'}
$bt=(Resolve-Path -LiteralPath $BuildTools).Path;$inputFile=(Resolve-Path -LiteralPath $Apk).Path
$jar=Join-Path $bt 'lib\apksigner.jar'
$test=@(& $java -jar $jar version);if($LASTEXITCODE -ne 0 -or $test -notcontains '0.9'){throw 'JDK/Android build tools preflight failed before accessing the key.'}
$pin='97581ad0245aab289d954c22212df08d12486af188ef7dc8f727d979909cc0e7'
if((Get-FileHash -LiteralPath $inputFile).Hash -ine 'bc87bd2553c3d20ef03bf6c4928edb91da1d4513fbc6152ccaf70dfed3eaf2d3'){throw 'Unexpected unsigned input; do not sign.'}
$out=Join-Path (Split-Path -LiteralPath $inputFile) 'Inkstone-Android-0.1.14-signed.apk';if(Test-Path -LiteralPath $out){throw 'Output exists; refusing to replace it.'}
if(!$KeyStore){$KeyStore=Read-Host 'Path to original Inkstone publisher keystore (local only)'}
if(!$Alias){$Alias=Read-Host 'Publisher key alias'}
$tmp=$out+'.'+[guid]::NewGuid()+'.tmp.apk'
& "$bt\zipalign.exe" -c -P 16 4 $inputFile;if($LASTEXITCODE){throw 'Alignment not verified.'}
Write-Host 'Enter passwords only at the Android apksigner prompts. Do not paste them into chat.'
& $java -jar $jar sign --ks $KeyStore --ks-key-alias $Alias --v4-signing-enabled false --out $tmp $inputFile
if($LASTEXITCODE){throw 'No verified release output.'}
$v=& $java -jar $jar verify --verbose --print-certs $tmp;if($LASTEXITCODE){throw 'Signature verification failed; temporary output is not approved.'}
$certs=@($v | Select-String '^Signer #\d+ certificate SHA-256 digest:\s*([a-fA-F0-9]{64})\s*$')
if($certs.Count -ne 1 -or $certs[0].Matches[0].Groups[1].Value -ine $pin){throw 'Publisher certificate mismatch. Do not install the temporary file.'}
Move-Item -LiteralPath $tmp -Destination $out
Get-FileHash -LiteralPath $out
