#Requires -Version 5.1
# Disposable test account only. Never run on a production account or as admin.
[CmdletBinding()]
param(
    [switch]$DisposableAccount,
    [string]$Setup,
    [string]$ReferenceExe,
    [string]$InteractiveCustomPath
)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

function Check([bool]$Ok, [string]$Diagnostic) {
    if (-not $Ok) { throw $Diagnostic }
}
Check $DisposableAccount.IsPresent '请在空白的可丢弃 Windows 测试账户中明确指定 -DisposableAccount。'
Check ([Environment]::Is64BitProcess -and $env:OS -eq 'Windows_NT') '需要 Windows x64 PowerShell。'
$me = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
Check (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) '请使用非管理员终端。'

$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..')).Path
$version = (Get-Content -LiteralPath (Join-Path $repo 'package.json') -Raw -Encoding UTF8 | ConvertFrom-Json).version
if (-not $Setup) { $Setup = Join-Path $repo "dist\Inkstone-$version-Setup-x64.exe" }
if (-not $ReferenceExe) { $ReferenceExe = Join-Path $repo 'dist\Inkstone.exe' }
$Setup = (Resolve-Path -LiteralPath $Setup).Path
$ReferenceExe = (Resolve-Path -LiteralPath $ReferenceExe).Path
$ref = (Get-FileHash -LiteralPath $ReferenceExe -Algorithm SHA256).Hash
$local = [Environment]::GetFolderPath('LocalApplicationData')
$defaultAppDir = Join-Path $local 'Programs\Inkstone'
$appDir = $defaultAppDir
if ($InteractiveCustomPath) {
    Check ($InteractiveCustomPath -match '^[A-Za-z]:\\[^<>:"|?*]+$') '请输入测试机上的本机绝对目录。'
    $appDir = $InteractiveCustomPath.TrimEnd('\')
    Check ($appDir -ne $defaultAppDir) '自定义测试路径必须不同于默认位置。'
}
$profileDir = Join-Path $local 'InkstoneNote'
$desktopLink = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) '砚记.lnk'
$startLink = Join-Path ([Environment]::GetFolderPath('Programs')) '砚记 Inkstone.lnk'
$app = Join-Path $appDir 'Inkstone.exe'
$uninstaller = Join-Path $appDir 'Uninstall.exe'
$reg = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\InkstoneNote.9cfb8816'
$run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$runName = 'InkstoneNote'
$ws = New-Object -ComObject WScript.Shell
function Read-Login {
    $key = Get-Item -LiteralPath $run -ErrorAction SilentlyContinue
    if ($null -ne $key) { return $key.GetValue($runName, $null) }
}
foreach ($path in @($appDir,$defaultAppDir,$profileDir,$reg,$startLink,$desktopLink)) {
    Check (-not (Test-Path -LiteralPath $path)) "检测到已有文件或设置，停止测试：$path"
}
Check ($null -eq (Read-Login)) '检测到已有启动项，停止测试。'

function Invoke-Installer([string]$Command, [string]$Options, [int]$Expected) {
    if ($Options) {
        $p = Start-Process -FilePath $Command -ArgumentList $Options -Wait -PassThru
    } else {
        $p = Start-Process -FilePath $Command -Wait -PassThru
    }
    Check ($p.ExitCode -eq $Expected) "$Command $Options 返回 $($p.ExitCode)，预期 $Expected"
}
function Check-Link([string]$Path, [string]$Target) {
    Check (Test-Path -LiteralPath $Path -PathType Leaf) "缺少快捷方式：$Path"
    Check ($ws.CreateShortcut($Path).TargetPath -eq $Target) "快捷方式指向错误：$Path"
}
function Check-Installed {
    Check ((Get-FileHash -LiteralPath $app -Algorithm SHA256).Hash -eq $ref) '已安装的 EXE 与便携版不一致。'
    $arp = Get-ItemProperty -LiteralPath $reg
    Check ($arp.DisplayVersion -eq $version -and $arp.InstallLocation -eq $appDir) '已安装应用记录错误。'
    Check ($arp.UninstallString -eq ('"' + $uninstaller + '"')) '卸载命令错误。'
    $files = @('Inkstone.exe','index.html','使用说明.txt','THIRD-PARTY-NOTICES.txt','Uninstall.exe')
    $proof = ($files | ForEach-Object { (Get-FileHash -LiteralPath (Join-Path $appDir $_) -Algorithm SHA256).Hash.ToLowerInvariant() }) -join ','
    Check ($arp.PayloadSHA256 -ceq $proof) '程序摘要登记错误。'
    Check-Link $startLink $app
    Check (Test-Path -LiteralPath $uninstaller) '缺少卸载程序。'
    Check ((Get-Content -LiteralPath (Join-Path $appDir '.inkstone-program') -Raw) -eq "InkstoneNote.Setup.9cfb8816`r`n") '安装归属记录错误。'
    Check (-not (Test-Path -LiteralPath (Join-Path $appDir 'InkstonePathCheck.exe'))) '验证辅助程序不应安装到程序目录。'
    Check (-not (Test-Path -LiteralPath (Join-Path $appDir '.inkstone-setup'))) '存在未完成的安装事务。'
}
function Check-Removed {
    foreach ($path in @($app,$uninstaller,$startLink,$reg)) {
        Check (-not (Test-Path -LiteralPath $path)) "卸载后仍存在：$path"
    }
    Check ((Get-Content -LiteralPath $marker -Raw) -eq $token) '卸载影响了用户配置目录。'
    Check ((Get-Content -LiteralPath $extra -Raw) -eq $token) '卸载删除了程序目录中的用户文件。'
    foreach ($name in $preserve) {
        $path = Join-Path $appDir $name
        Check ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -eq $digest[$name]) "用户文件变动：$name"
    }
}

foreach ($name in @('Local\InkstoneNote.1.9cfb8816','Local\InkstoneNote.Setup.9cfb8816')) {
    $created = $false
    $mutex = [Threading.Mutex]::new($false, $name, [ref]$created)
    try {
        Check $created "检测到已有互斥体：$name"
        Invoke-Installer $Setup '/S' 32
        Check (-not (Test-Path -LiteralPath $appDir)) '软件运行时不应安装。'
    } finally { $mutex.Dispose() }
}
Write-Host 'PASS app lock + setup lock'
Invoke-Installer $Setup '/S /CHECK' 0
Check (-not (Test-Path -LiteralPath $appDir)) '预检不应产生安装目录。'
Check (-not (Test-Path -LiteralPath $reg)) '预检不应写卸载登记。'
Write-Host 'PASS dry run preflight without installation'

$token = [Guid]::NewGuid().ToString()
$marker = Join-Path $profileDir 'qa-note.txt'
$extra = Join-Path $appDir 'qa-extra.txt'
New-Item -ItemType Directory -Path $profileDir | Out-Null
Set-Content -LiteralPath $marker -Value $token -NoNewline -Encoding ASCII

if ($InteractiveCustomPath) {
    Write-Host "在安装界面输入或浏览选择：$appDir"
    Write-Host '保持桌面快捷方式未勾选；完成页点击「完成」，不要选择「打开砚记」。'
    Invoke-Installer $Setup '' 0
    Check-Installed
    Check (-not (Test-Path -LiteralPath $defaultAppDir)) '程序不应同时安装到默认位置。'
}
# /D must never redirect installation. Repair silently follows registration.
Invoke-Installer $Setup ("/S /D=" + $profileDir) 0
Check-Installed
Check (-not (Test-Path -LiteralPath $desktopLink)) '新装默认不应创建桌面快捷方式。'
Check (-not (Test-Path -LiteralPath (Join-Path $profileDir 'Inkstone.exe'))) '错误接受了 /D。'
Check ($null -eq (Read-Login)) '安装默认不应创建开机启动项。'
Set-Content -LiteralPath $extra -Value $token -NoNewline -Encoding ASCII
$preserve = @('测试笔记.json','测试原件.pdf','临时备份.zip','实验目录\keep.txt')
$digest = @{}
function Write-Fixtures {
    New-Item -ItemType Directory -Path (Join-Path $appDir '实验目录') | Out-Null
    foreach ($name in $preserve) {
        $path = Join-Path $appDir $name
        Check (-not (Test-Path -LiteralPath $path)) '测试文件名冲突，停止。'
        [IO.File]::WriteAllBytes($path, [Text.Encoding]::UTF8.GetBytes($token + $name))
        $digest[$name] = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash
    }
}
Write-Fixtures
Write-Host 'PASS per-user install + shortcuts + executable hash + Apps & Features'

# Keep a later payload file open without FILE_SHARE_DELETE. Earlier files
# must be restored to their exact pre-upgrade values when swapping fails.
$html = Join-Path $appDir 'index.html'
$before = (Get-FileHash -LiteralPath $html).Hash
$original = [IO.File]::ReadAllBytes($html)
Add-Content -LiteralPath $html -Value "<!--qa:$token-->" -Encoding UTF8
$edited = (Get-FileHash -LiteralPath $html).Hash
Invoke-Installer $Setup '/S' 18021
Check ((Get-FileHash -LiteralPath $html).Hash -eq $edited) '同名的未知内容不应被替换。'
# Restore only our own exact fixture before the separate lock/rollback trial.
[IO.File]::WriteAllBytes($html,$original)
Check-Installed
$locked = [IO.File]::Open((Join-Path $appDir 'THIRD-PARTY-NOTICES.txt'), 'Open', 'Read', 'Read')
try { Invoke-Installer $Setup '/S' 1603 } finally { $locked.Dispose() }
Check ((Get-FileHash -LiteralPath $html).Hash -eq $before) '安装失败没有还原先前文件。'
Check-Installed
Set-ItemProperty -LiteralPath $reg -Name DisplayVersion -Value '99.0.0'
try { Invoke-Installer $Setup '/S' 1638 } finally {
    Set-ItemProperty -LiteralPath $reg -Name DisplayVersion -Value $version
}
Invoke-Installer $Setup '/S /DESKTOP=1' 0
Check-Installed
Check-Link $desktopLink $app
Check ((Get-FileHash -LiteralPath $html).Hash -eq $before) '修复安装没有恢复页面。'
Write-Host 'PASS locked-file compensation + downgrade refusal + same-version repair + opt-in desktop'

$customLink = $ws.CreateShortcut($desktopLink)
$other = Join-Path $env:SystemRoot 'System32\notepad.exe'
$customLink.TargetPath = $other
$customLink.Save()
$foreign = '"' + (Join-Path $profileDir 'qa-portable\Inkstone.exe') + '" --inkstone-login'
$owned = '"' + $app + '" --inkstone-login'
if (-not (Test-Path -LiteralPath $run)) { New-Item -Path $run -Force | Out-Null }
try {
    New-ItemProperty -LiteralPath $run -Name $runName -Value $foreign -PropertyType String | Out-Null
    Invoke-Installer $uninstaller '/S' 0
    Check-Removed
    Check-Link $desktopLink $other
    Check ((Read-Login) -eq $foreign) '卸载不得删除便携版或其他程序的启动项。'
    Remove-Item -LiteralPath $desktopLink
    foreach ($name in $preserve) {
        $path = Join-Path $appDir $name
        Check ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -eq $digest[$name]) "停止清理非预期测试文件：$name"
        Remove-Item -LiteralPath $path
    }
    [IO.Directory]::Delete((Join-Path $appDir '实验目录'),$false)
    if ($InteractiveCustomPath) {
        Write-Host "重新安装时选择同一自定义程序位置：$appDir"
        Write-Host '这次仍保持不启动砚记；测试脚本将通过无交互修复创建桌面快捷方式。'
        # The previous run deliberately left one unrelated test file.
        # Remove only that exact known fixture in the disposable test account.
        Check ((Get-Content -LiteralPath $extra -Raw) -eq $token) '保护文件和预期测试数据不同。'
        Remove-Item -LiteralPath $extra
        Invoke-Installer $Setup '' 0
        Set-Content -LiteralPath $extra -Value $token -NoNewline -Encoding ASCII
    } else {
        # A fresh install intentionally won't claim a nonempty directory.
        Check ((Get-Content -LiteralPath $extra -Raw) -eq $token) '保护文件和预期测试数据不同。'
        Remove-Item -LiteralPath $extra
    }
    Invoke-Installer $Setup '/S /DESKTOP=1' 0
    if (-not $InteractiveCustomPath) { Set-Content -LiteralPath $extra -Value $token -NoNewline -Encoding ASCII }
    Check-Installed
    Check ((Read-Login) -eq $foreign) '安装不得重定向原启动项。'
    Write-Fixtures
    Set-ItemProperty -LiteralPath $run -Name $runName -Value $owned
    Invoke-Installer $uninstaller '/S' 0
    Check-Removed
    Check ($null -eq (Read-Login)) '卸载没有清理安装版自己的启动项。'
    Check (-not (Test-Path -LiteralPath $desktopLink)) '卸载没有清理安装版自己的桌面快捷方式。'
} finally {
    if ((Read-Login) -in @($foreign, $owned)) {
        Remove-ItemProperty -LiteralPath $run -Name $runName
    }
}
Write-Host 'PASS uninstall + data retained + owned/foreign shortcuts and startup entries'
Write-Host '仅安装器测试完成。测试标记文件有意保留；请还原测试虚拟机快照。'

