; 砚记 · per-user Windows x64 setup. Compile through build.py, not from a vault.
Target amd64-unicode
Unicode true
RequestExecutionLevel user
ManifestDPIAware true
ManifestSupportedOS Win10
SetCompressor /FINAL zlib
SetDateSave off
CRCCheck force
AllowSkipFiles off
ShowInstDetails nevershow
ShowUninstDetails nevershow

!include "LogicLib.nsh"
!include "Win\COM.nsh"
!include "WinVer.nsh"
!include "WordFunc.nsh"
!include "FileFunc.nsh"
!include "build.nsh"

!define APPDIR "$LOCALAPPDATA\Programs\Inkstone"
!define APPKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\InkstoneNote.9cfb8816"
!define OWNER "InkstoneNote.Setup.9cfb8816"
!define RUNKEY "Software\Microsoft\Windows\CurrentVersion\Run"
!define STARTLINK "$SMPROGRAMS\砚记 Inkstone.lnk"
!define DESKLINK "$DESKTOP\砚记.lnk"
!define STAGE "$INSTDIR\.inkstone-setup"

Name "砚记 Inkstone"
Caption "安装砚记 ${VERSION}"
UninstallCaption "卸载砚记"
BrandingText " "
SetFont /LANG=2052 "Microsoft YaHei UI" 9
OutFile "${SETUP_FILE}"
InstallDir "${APPDIR}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=2052 "ProductName" "砚记 Inkstone"
VIAddVersionKey /LANG=2052 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "FileVersion" "${VERSION}.0"
VIAddVersionKey /LANG=2052 "FileDescription" "砚记 · Windows 安装向导"
VIAddVersionKey /LANG=2052 "LegalCopyright" "Inkstone · 第三方许可见 THIRD-PARTY-NOTICES.txt"

Icon "app.ico"
UninstallIcon "app.ico"
; No second/legacy wizard window. The real section runs after native consent.
Page instfiles
UninstPage instfiles
LoadLanguageFile "${NSISDIR}\Contrib\Language files\SimpChinese.nlf"

Var SetupLock
Var AppLock
Var OldVersion
Var OldSize
Var OldProof
Var FailureStage
Var WantDesktop
Var NewStart
Var NewDesk
Var StageCreated
Var LinkFile
Var LinkOwned
Var AppOwned
Var NewRoot

; Never terminate a running process. The same mutex is held by older portable
; editions, including a hidden window or an instance waiting in the tray.
!macro LockApplication
  System::Call 'kernel32::CreateMutexW(p0,i0,w"Local\InkstoneNote.Setup.9cfb8816")p.r0 ?e'
  Pop $1
  ${If} $0 P= 0
  ${OrIf} $1 = 183
    MessageBox MB_ICONEXCLAMATION|MB_OK "[INK-L01] 另一个安装或卸载程序正在运行，或无法获取安装锁。请稍后重试。" /SD IDOK
    SetErrorLevel 32
    Quit
  ${EndIf}
  StrCpy $SetupLock $0
!macroend

!macro AcquireApp
  ${If} $AppLock == ""
    System::Call 'kernel32::CreateMutexW(p0,i0,w"Local\InkstoneNote.1.9cfb8816")p.r0 ?e'
    Pop $1
    ${If} $0 P= 0
    ${OrIf} $1 = 183
      ${If} $0 P<> 0
        System::Call 'kernel32::CloseHandle(p r0)'
      ${EndIf}
      StrCpy $WText "[INK-L02] 请先保存笔记并从托盘退出所有砚记窗口（包括便携版），再重新检测。"
    ${Else}
      StrCpy $AppLock $0
    ${EndIf}
  ${EndIf}
!macroend

Function UnlockApplication
  System::Call 'kernel32::CloseHandle(p $AppLock)'
  System::Call 'kernel32::CloseHandle(p $SetupLock)'
FunctionEnd

!macro ProgramFiles Action
  !insertmacro ${Action} "Inkstone.exe"
  !insertmacro ${Action} "index.html"
  !insertmacro ${Action} "使用说明.txt"
  !insertmacro ${Action} "THIRD-PARTY-NOTICES.txt"
  !insertmacro ${Action} "Uninstall.exe"
!macroend

!macro Files Action
  !insertmacro ProgramFiles ${Action}
  !insertmacro ${Action} ".inkstone-program"
!macroend

!include "path-preflight.nsh"

; Resolve an existing shortcut locally without asking the Shell to search
; for a missing target. Never overwrite or remove another program's link.
!macro LinkCheck Prefix
Function ${Prefix}CheckLink
  StrCpy $LinkOwned 0
  IfFileExists "$LinkFile" 0 done
  System::Call 'kernel32::GetFileAttributesW(w"$LinkFile")i.r0'
  IntOp $0 $0 & 0x410
  StrCmp $0 0 0 done
  System::Call 'ole32::CoInitializeEx(p0,i2)i.r7'
  !insertmacro ComHlpr_CreateInProcInstance ${CLSID_ShellLink} ${IID_IShellLink} r0 ""
  ${If} $0 P<> 0
    ${IUnknown::QueryInterface} $0 '("${IID_IPersistFile}",.r1)'
    ${If} $1 P<> 0
      ${IPersistFile::Load} $1 '("$LinkFile",0).r2'
      ${If} $2 = 0
        ${IShellLink::GetPath} $0 '(.r3,${NSIS_MAX_STRLEN},0,0).r2'
        ${If} $2 = 0
        ${AndIf} $3 == "$INSTDIR\Inkstone.exe"
          ${IShellLink::GetArguments} $0 '(.r3,${NSIS_MAX_STRLEN}).r2'
          ${If} $2 = 0
          ${AndIf} $3 == ""
            StrCpy $LinkOwned 1
          ${EndIf}
        ${EndIf}
      ${EndIf}
      ${IUnknown::Release} $1 ""
    ${EndIf}
    ${IUnknown::Release} $0 ""
  ${EndIf}
  ${If} $7 = 0
  ${OrIf} $7 = 1
    System::Call 'ole32::CoUninitialize()'
  ${EndIf}
  done:
FunctionEnd
!macroend
!insertmacro LinkCheck ""
!insertmacro LinkCheck "un."

!include "wizard.nsh"

Function .onInit
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP|MB_OK "砚记需要 Windows 10 或更高版本的 x64 系统。" /SD IDOK
    SetErrorLevel 1150
    Quit
  ${EndIf}
  ; Ignore the unvalidated native /D= override. The wizard is the only
  ; source of a custom location; silent mode uses the registered/default path.
  SetShellVarContext current
  StrCpy $PathChoice "${APPDIR}"
  !insertmacro LockApplication
  Call ReadRegistration
  ${If} $CheckCode <> 0
    Call StopForCheck
  ${EndIf}
  ${If} $AppOwned = 1
    StrCpy $PathChoice $OldLocation
  ${EndIf}
  StrCpy $INSTDIR $PathChoice
  !insertmacro PrepareGuard
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/CHECK" $1
  ${IfNot} ${Errors}
  ${AndIf} $1 == ""
    !insertmacro AcquireApp
    ${If} $AppLock == ""
      MessageBox MB_ICONEXCLAMATION|MB_OK "$WText" /SD IDOK
      SetErrorLevel 32
      Quit
    ${EndIf}
    Call CheckTarget
    ${If} $CheckCode <> 0
      Call StopForCheck
    ${EndIf}
    MessageBox MB_ICONINFORMATION|MB_OK "安装位置预检通过（INK-P00）：$INSTDIR。$\r$\n未执行安装。写入权限、快捷方式和 WebView2 启动需实际安装时验证。" /SD IDOK
    SetErrorLevel 0
    Quit
  ${EndIf}
  StrCpy $WantDesktop 0
  ${GetParameters} $0
  ${GetOptions} $0 "/DESKTOP=" $1
  ${If} $1 == "1"
    StrCpy $WantDesktop 1
  ${EndIf}
  ClearErrors
  Call BeginWizard
  SetSilent silent
FunctionEnd

Function un.onInit
  SetShellVarContext current
  !insertmacro LockApplication
  StrCpy $PathChoice $INSTDIR
  !insertmacro PrepareGuard
  Call un.CheckTarget
  ${If} $CheckCode <> 0
    Call un.StopForCheck
  ${EndIf}
  Call un.BeginWizard
  SetSilent silent
FunctionEnd

; Registry metadata belongs to this installer only. No recursive deletion,
; no change to Windows' StartupApproved overrides, no HKLM writes.
!macro RegistrationValues Action
  !insertmacro ${Action} "DisplayName"
  !insertmacro ${Action} "Publisher"
  !insertmacro ${Action} "DisplayIcon"
  !insertmacro ${Action} "UninstallString"
  !insertmacro ${Action} "QuietUninstallString"
  !insertmacro ${Action} "EstimatedSize"
  !insertmacro ${Action} "NoModify"
  !insertmacro ${Action} "NoRepair"
  !insertmacro ${Action} "DisplayVersion"
  !insertmacro ${Action} "InstallLocation"
  !insertmacro ${Action} "InstallMarker"
  !insertmacro ${Action} "PayloadSHA256"
!macroend

!macro DeleteOwnRegistrationValue Name
  DeleteRegValue HKCU "${APPKEY}" "${Name}"
!macroend

!macro ClearRegistration
  !insertmacro RegistrationValues DeleteOwnRegistrationValue
  DeleteRegKey /ifempty HKCU "${APPKEY}"
!macroend

!macro CheckOwnValueGone Name
  System::Call 'advapi32::RegQueryValueExW(p r6,w"${Name}",p0,p0,p0,*i.r5)i.r0'
  IntCmp $0 2 +2
  StrCpy $R0 1
!macroend

Function un.CheckRegistrationGone
  ; Distinguish absent values from ACL failures. Keep unrelated values or
  ; subkeys; only our named metadata must be absent.
  StrCpy $R0 0
  StrCpy $0 ""
  System::Call 'advapi32::RegOpenKeyExW(p -2147483647,w"${APPKEY}",i0,i0x101,*p.r6)i.r0'
  StrCmp $0 "" reg_remains
  StrCmpS $0 "error" reg_remains
  IntCmp $0 2 done
  IntCmp $0 3 done
  IntCmp $0 0 +2
  Goto reg_remains
  !insertmacro RegistrationValues CheckOwnValueGone
  System::Call 'advapi32::RegCloseKey(p r6)i'
  Return
  reg_remains:
  StrCpy $R0 1
  done:
FunctionEnd

!macro Register Version Size Proof
  WriteRegStr HKCU "${APPKEY}" "InstallMarker" "${OWNER}"
  WriteRegStr HKCU "${APPKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${APPKEY}" "DisplayName" "砚记 Inkstone"
  WriteRegStr HKCU "${APPKEY}" "DisplayVersion" "${Version}"
  WriteRegStr HKCU "${APPKEY}" "Publisher" "Inkstone"
  WriteRegStr HKCU "${APPKEY}" "DisplayIcon" '"$INSTDIR\Inkstone.exe",0'
  WriteRegStr HKCU "${APPKEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${APPKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${APPKEY}" "EstimatedSize" "${Size}"
  WriteRegDWORD HKCU "${APPKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${APPKEY}" "NoRepair" 1
  WriteRegStr HKCU "${APPKEY}" "PayloadSHA256" "${Proof}"
!macroend

!macro SwitchFile Name
  ClearErrors
  ${If} ${FileExists} "$INSTDIR\${Name}"
    ; A file cannot become ours just because it appeared after preflight.
    StrCmp $AppOwned 1 0 rollback
    Rename "$INSTDIR\${Name}" "${STAGE}\old-${Name}"
    IfErrors rollback
  ${EndIf}
  Rename "${STAGE}\${Name}" "$INSTDIR\${Name}"
  IfErrors rollback
!macroend

!macro RestoreFile Name
  ; All five staged files existed before the first rename. A missing staged
  ; entry means this specific replacement was moved into its final location.
  ${IfNot} ${FileExists} "${STAGE}\${Name}"
    Delete "$INSTDIR\${Name}"
  ${EndIf}
  ${If} ${FileExists} "${STAGE}\old-${Name}"
    Rename "${STAGE}\old-${Name}" "$INSTDIR\${Name}"
  ${EndIf}
!macroend

!macro DeleteStaged Name
  Delete "${STAGE}\${Name}"
!macroend
!macro DeletePrevious Name
  Delete "${STAGE}\old-${Name}"
!macroend

Function CleanStaging
  ${If} $StageCreated = 1
    SetOutPath "$TEMP"
    !insertmacro Files DeleteStaged
    ; Leave any un-restored backups untouched.
    RMDir "${STAGE}"
    ${If} $NewRoot = 1
      RMDir "$INSTDIR"
    ${EndIf}
  ${EndIf}
FunctionEnd

Function .onInstFailed
  Call CleanStaging
FunctionEnd

!macro InstallLink Link Flag
  StrCpy $LinkFile "${Link}"
  ${If} ${FileExists} "$LinkFile"
    Call CheckLink
    StrCmp $LinkOwned 1 0 rollback
  ${Else}
    ClearErrors
    CreateShortcut "$LinkFile" "$INSTDIR\Inkstone.exe" "" "$INSTDIR\Inkstone.exe" 0 SW_SHOWNORMAL "" "砚记 · 本地笔记"
    IfErrors rollback
    StrCpy ${Flag} 1
  ${EndIf}
!macroend

Section "砚记"
  !insertmacro Progress "" 0 "核对安装位置和程序归属"
  Call CheckTarget
  ${If} $CheckCode <> 0
    Goto install_rejected
  ${EndIf}
  StrCpy $FailureStage "创建程序目录"
  !insertmacro Progress "" 1 "准备独立的暂存目录"
  ClearErrors
  System::Call 'kernel32::GetFileAttributesW(w"$INSTDIR")i.r0'
  ${If} $0 = -1
    StrCpy $NewRoot 1
  ${EndIf}
  CreateDirectory "$INSTDIR"
  IfErrors stage_error
  ; Freshly created parents must still be real, local directories.
  Call CheckTarget
  ${If} $CheckCode <> 0
    Goto install_rejected
  ${EndIf}
  System::Call 'kernel32::CreateDirectoryW(w"${STAGE}",p0)i.r0'
  StrCmp $0 0 stage_error
  StrCpy $StageCreated 1
  SetOutPath "${STAGE}"
  IfErrors stage_error
  StrCpy $FailureStage "解压程序文件"
  !insertmacro Progress "" 2 "解压砚记程序和离线编辑器"
  ClearErrors
  File "Inkstone.exe"
  File "index.html"
  File "使用说明.txt"
  File "THIRD-PARTY-NOTICES.txt"
  IfErrors stage_error
  StrCpy $FailureStage "生成卸载程序"
  !insertmacro Progress "" 3 "生成专属卸载程序和归属记录"
  ClearErrors
  WriteUninstaller "${STAGE}\Uninstall.exe"
  IfErrors stage_error
  FileOpen $3 "${STAGE}\.inkstone-program" w
  IfErrors stage_error
  FileWrite $3 "${OWNER}$\r$\n"
  FileClose $3
  IfErrors stage_error
  SetOutPath "$INSTDIR"
  IfErrors stage_error
  StrCpy $FailureStage "替换程序文件"
  !insertmacro Progress "" 4 "切换到已解压的程序文件"
  !insertmacro Files SwitchFile
  StrCpy $FailureStage "创建快捷方式"
  !insertmacro Progress "" 5 "核对并创建快捷方式"
  !insertmacro InstallLink "${STARTLINK}" $NewStart
  ${If} $WantDesktop = 1
    !insertmacro InstallLink "${DESKLINK}" $NewDesk
  ${EndIf}
  StrCpy $FailureStage "登记应用"
  !insertmacro Progress "" 6 "验证当前用户的应用登记"
  ClearErrors
  !insertmacro Register "${VERSION}" "${SIZE_KB}" "${PAYLOAD_PROOF}"
  IfErrors registry_error
  ReadRegStr $0 HKCU "${APPKEY}" "DisplayVersion"
  StrCmp $0 "${VERSION}" 0 registry_error
  ReadRegStr $0 HKCU "${APPKEY}" "UninstallString"
  StrCmp $0 '"$INSTDIR\Uninstall.exe"' 0 registry_error
  ReadRegStr $0 HKCU "${APPKEY}" "PayloadSHA256"
  StrCmpS $0 "${PAYLOAD_PROOF}" 0 registry_error
  ReadRegStr $0 HKCU "${APPKEY}" "InstallLocation"
  StrCmpS $0 $INSTDIR 0 registry_error
  ReadRegStr $0 HKCU "${APPKEY}" "InstallMarker"
  StrCmpS $0 "${OWNER}" 0 registry_error
  StrCpy $FailureStage "核对已写入文件"
  !insertmacro Progress "" 7 "校验五个程序文件并清理临时副本"
  ; Rehash the installed bytes before releasing any old backups.
  StrCpy $GuardMode "post"
  Call VerifyInstalledFiles
  StrCmp $CheckCode 0 0 registry_error
  !insertmacro Files DeletePrevious
  ClearErrors
  RMDir "${STAGE}"
  ${If} ${Errors}
    StrCpy $WNotice "程序已写入，但暂存目录未清理。请退出占用文件的程序，保留副本并检查 ${STAGE}。"
  ${EndIf}
  StrCpy $StageCreated 0
  SetErrorLevel 0
  ${If} $WNotice != ""
    SetErrorLevel 1603
  ${EndIf}
  Call FinishWizard
  Goto installed
  install_rejected:
    Call ExplainCheck
    StrCpy $WText "[$CheckTag] $CheckText"
    Call ReportFailure
    SetErrorLevel $CheckCode
    Quit
  registry_error:
    ${If} $AppOwned = 1
      !insertmacro Register "$OldVersion" "$OldSize" "$OldProof"
    ${Else}
      !insertmacro ClearRegistration
    ${EndIf}
  rollback:
    ${If} $NewStart = 1
      Delete "${STARTLINK}"
    ${EndIf}
    ${If} $NewDesk = 1
      Delete "${DESKLINK}"
    ${EndIf}
    !insertmacro Files RestoreFile
  stage_error:
    Call CleanStaging
    StrCpy $WText "[INK-I01] $FailureStage 未完成。请检查可用空间、文件占用和同名快捷方式。未还原的程序副本保留在 ${STAGE}。"
    Call ReportFailure
    SetErrorLevel 1603
    Quit
  installed:
SectionEnd

!macro RemoveOwnedLink Link
  StrCpy $LinkFile "${Link}"
  Call un.CheckLink
  ${If} $LinkOwned = 0
  ${AndIf} ${FileExists} "$LinkFile"
    StrCpy $WNotice "未确认归属的同名快捷方式已保留。请核对桌面和开始菜单。"
  ${EndIf}
  ${If} $LinkOwned = 1
    ClearErrors
    Delete "$LinkFile"
    IfErrors removal_error
  ${EndIf}
!macroend

!macro RemovePayload Name
  ${If} ${FileExists} "$INSTDIR\${Name}"
    ClearErrors
    Delete "$INSTDIR\${Name}"
    IfErrors removal_error
  ${EndIf}
!macroend

Section "Uninstall"
  !insertmacro Progress "un." 0 "核对卸载登记和五个程序文件"
  Call un.CheckTarget
  ${If} $CheckCode <> 0
    Call un.ExplainCheck
    StrCpy $WText "[$CheckTag] $CheckText"
    Call un.ReportFailure
    SetErrorLevel $CheckCode
    Quit
  ${EndIf}
  StrCpy $FailureStage "清理快捷方式"
  !insertmacro Progress "un." 1 "移除已验证属于砚记的快捷方式"
  SetOutPath "$TEMP"
  !insertmacro RemoveOwnedLink "${STARTLINK}"
  !insertmacro RemoveOwnedLink "${DESKLINK}"
  StrCpy $FailureStage "清理启动项"
  !insertmacro Progress "un." 2 "核对当前用户的开机启动项"
  ReadRegStr $0 HKCU "${RUNKEY}" "InkstoneNote"
  ${If} $0 == '"$INSTDIR\Inkstone.exe" --inkstone-login'
    ClearErrors
    DeleteRegValue HKCU "${RUNKEY}" "InkstoneNote"
    IfErrors removal_error
  ${EndIf}
  ; Only these files, never a recursive purge. Keep the validating receipt
  ; until the registry cleanup has succeeded. A failed cleanup can then be
  ; repaired at the same path without ever claiming an unmarked directory.
  StrCpy $FailureStage "移除程序文件"
  !insertmacro Progress "un." 3 "移除已核验的程序文件"
  !insertmacro ProgramFiles RemovePayload
  StrCpy $FailureStage "移除卸载登记"
  !insertmacro Progress "un." 4 "清理并核对应用登记"
  !insertmacro ClearRegistration
  Call un.CheckRegistrationGone
  IntCmp $R0 0 +2
  Goto restore_registration
  StrCpy $FailureStage "清理归属标记"
  !insertmacro Progress "un." 5 "检查程序目录，保留用户文件"
  ClearErrors
  Delete "$INSTDIR\.inkstone-program"
  IfErrors restore_registration
  ; RemoveDirectoryW does not traverse directory links or remove contents.
  ; ERROR_DIR_NOT_EMPTY can be expected with protected user files, but it
  ; must be distinguished from a completely removed installation directory.
  System::Call 'kernel32::RemoveDirectoryW(w d)i.r0 ?e'
  Pop $1
  SetErrorLevel 0
  ${If} $0 = 0
    ${If} $1 = 145
      StrCpy $WNotice "$WNotice 已移除登记和已核验的程序文件。原目录仍有其他内容，已完整保留，请自行核对。"
    ${Else}
      StrCpy $WNotice "程序文件已移除，但原目录无法清理（Windows $1）。请检查占用或访问权限。"
      SetErrorLevel 1603
    ${EndIf}
  ${EndIf}
  Call un.FinishWizard
  Goto removed
  restore_registration:
    !insertmacro Register "$OldVersion" "$OldSize" "$OldProof"
  removal_error:
    StrCpy $WText "[INK-U01] $FailureStage 未完成。请退出程序并检查文件占用；必要时用同一安装包修复后再卸载。笔记与备份未删除。"
    Call un.ReportFailure
    SetErrorLevel 1603
    Quit
  removed:
SectionEnd

