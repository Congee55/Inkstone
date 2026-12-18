; Shared installation/repair/uninstall policy. The native helper queries
; actual disk and profile metadata with no change to files or registry.
Var OldLocation
Var CheckCode
Var CheckText
Var CheckTag
Var PathChoice
Var GuardMode

!macro PrepareGuard
  InitPluginsDir
  ClearErrors
  File "/oname=$PLUGINSDIR\InkstonePathCheck.exe" "InkstonePathCheck.exe"
  IfErrors 0 +4
  MessageBox MB_ICONSTOP|MB_OK "[INK-P08] 无法准备程序目录检查。安装未开始。" /SD IDOK
  SetErrorLevel 18008
  Quit
!macroend

!macro SetCheck Code
  StrCpy $CheckCode "${Code}"
  Return
!macroend

!macro Registration Prefix
Function ${Prefix}ReadRegistration
  SetShellVarContext current
  SetRegView 64
  StrCpy $CheckCode 0
  StrCpy $AppOwned 0
  StrCpy $OldLocation ""
  StrCpy $OldVersion ""
  StrCpy $0 ""
  ; Native HKCU + KEY_QUERY_VALUE | KEY_WOW64_64KEY.
  System::Call 'advapi32::RegOpenKeyExW(p -2147483647,w"${APPKEY}",i0,i0x101,*p.r1)i.r0'
  StrCmp $0 "" reg_unreadable
  StrCmpS $0 "error" reg_unreadable
  IntCmp $0 2 reg_absent
  IntCmp $0 3 reg_absent
  IntCmp $0 0 +2
  Goto reg_unreadable
  System::Call 'advapi32::RegCloseKey(p r1)i'
  ReadRegStr $0 HKCU "${APPKEY}" "InstallMarker"
  StrCmp $0 "${OWNER}" 0 reg_conflict
  ReadRegStr $OldLocation HKCU "${APPKEY}" "InstallLocation"
  StrCmp $OldLocation "" reg_conflict
  ReadRegStr $OldVersion HKCU "${APPKEY}" "DisplayVersion"
  StrCmp $OldVersion "" reg_conflict
  ReadRegDWORD $OldSize HKCU "${APPKEY}" "EstimatedSize"
  ReadRegStr $OldProof HKCU "${APPKEY}" "PayloadSHA256"
  ${VersionCompare} "$OldVersion" "${VERSION}" $0
  IntCmp $0 1 version_newer
  StrCpy $AppOwned 1
  ClearErrors
  Return
  reg_absent:
  !if "${Prefix}" == "un."
    Goto reg_conflict
  !endif
  ClearErrors
  Return
  reg_conflict:
  !insertmacro SetCheck 18004
  reg_unreadable:
  !insertmacro SetCheck 18005
  version_newer:
  !insertmacro SetCheck 1638
FunctionEnd
!macroend

!macro Preflight Prefix
Function ${Prefix}CheckTarget
  Call ${Prefix}ReadRegistration
  IntCmp $CheckCode 0 +2
  Return
  StrCpy $GuardMode "first"
  ${If} $AppOwned = 1
    ; Never move a registered installation silently. Registry location
    ; comparison also protects the uninstaller against _?= overrides.
    StrCmp $INSTDIR $OldLocation 0 wrong_location
    !if "${Prefix}" == "un."
      StrCpy $GuardMode "uninstall"
    !else
      StrCpy $GuardMode "owned"
      ${If} $OldVersion == "0.2.6"
      ${AndIf} $INSTDIR == "${APPDIR}"
        StrCpy $GuardMode "legacy-fixed"
      ${EndIf}
    !endif
  ${EndIf}

  ; Pass the exact original user string via environment, not command-line
  ; interpolation. After a successful check the validated spelling must
  ; also equal the path NSIS will use for the file operations.
  StrCpy $0 "$PathChoice"
  StrCpy $1 "$GuardMode"
  System::Call 'kernel32::SetEnvironmentVariableW(w"INKSTONE_SETUP_PATH",w r0)i.r2'
  IntCmp $2 0 helper_error
  System::Call 'kernel32::SetEnvironmentVariableW(w"INKSTONE_SETUP_MODE",w r1)i.r2'
  IntCmp $2 0 helper_error
  ClearErrors
  ExecWait '"$PLUGINSDIR\InkstonePathCheck.exe"' $CheckCode
  IfErrors helper_error
  Call ${Prefix}ClearPathInput
  IntCmp $CheckCode 0 +2
  Return
  StrCmpS $INSTDIR $PathChoice 0 wrong_location
  ClearErrors
  Return
  wrong_location:
  !insertmacro SetCheck 18003
  helper_error:
  Call ${Prefix}ClearPathInput
  !insertmacro SetCheck 18008
FunctionEnd

Function ${Prefix}ClearPathInput
  System::Call 'kernel32::SetEnvironmentVariableW(w"INKSTONE_SETUP_PATH",p0)i'
  System::Call 'kernel32::SetEnvironmentVariableW(w"INKSTONE_SETUP_MODE",p0)i'
FunctionEnd

Function ${Prefix}ExplainCheck
  IntOp $0 $CheckCode - 18000
  IntFmt $CheckTag "INK-P%02d" $0
  ${Switch} $CheckCode
    ${Case} 1638
      StrCpy $CheckTag "INK-V01"
      StrCpy $CheckText "已安装较新版本 $OldVersion。请勿用旧安装器覆盖或卸载。"
      ${Break}
    ${Case} 18001
      StrCpy $CheckText "无法确认 Windows 的本地数据或系统目录。未开始安装。"
      ${Break}
    ${Case} 18002
      StrCpy $CheckText "请选择本机固定磁盘上的文件夹。不能使用网盘、移动磁盘或映射盘。"
      ${Break}
    ${Case} 18003
      StrCpy $CheckText "程序路径与已登记的安装地址不符。要换位置，请先正常卸载，再重新安装。"
      ${Break}
    ${Case} 18004
      StrCpy $CheckText "无法核实砚记安装登记的归属。现有登记未改变。"
      ${Break}
    ${Case} 18005
      StrCpy $CheckText "无法读取当前用户的砚记卸载登记。请检查当前 Windows 账户。"
      ${Break}
    ${Case} 18006
      StrCpy $CheckText "路径或上级文件夹经过目录联接、符号链接或其他重解析点。请选择实际位置。"
      ${Break}
    ${Case} 18007
      StrCpy $CheckText "程序路径存在同名文件，或某个程序文件的位置是文件夹。请选择其他位置。"
      ${Break}
    ${Case} 18008
      StrCpy $CheckText "无法检查该路径。请确认本机账户可以访问，然后重试。"
      ${Break}
    ${Case} 18010
      StrCpy $CheckText "上次安装的暂存位置仍存在。请先保留程序副本，不要清理笔记文件。"
      ${Break}
    ${Case} 18011
      StrCpy $CheckText "请输入本机绝对路径（例如 D:\应用\Inkstone，最长 200 字符）。不能使用盘符根目录、相对路径或保留名称。"
      ${Break}
    ${Case} 18012
      StrCpy $CheckText "不能将程序安装到系统目录、账户目录、其他用户目录或砚记本机数据位置。"
      ${Break}
    ${Case} 18013
      StrCpy $CheckText "该位置与笔记库重叠。请选择单独的程序文件夹，不会改动笔记保存位置。"
      ${Break}
    ${Case} 18014
      StrCpy $CheckText "首次安装需要空文件夹或尚未创建的文件夹。请另选位置；不会覆盖已有内容。"
      ${Break}
    ${Case} 18015
      StrCpy $CheckText "未找到有效的安装标记，无法确认这些程序文件属于砚记，因此未覆盖或删除。"
      ${Break}
    ${Case} 18016
      StrCpy $CheckText "路径包含 Windows 短文件名或别名。请通过浏览选择实际的完整文件夹名。"
      ${Break}
    ${Case} 18017
      StrCpy $CheckText "无法核对已有笔记库的位置。请用默认程序位置，或先在砚记中检查保存位置。"
      ${Break}
    ${Case} 18018
      StrCpy $CheckText "无法完整核对 Windows 账户目录。请使用默认程序位置。"
      ${Break}
    ${Case} 18019
      StrCpy $CheckText "当前账户没有写入权限，请选择可写入的位置。"
      ${Break}
    ${Case} 18020
      StrCpy $CheckText "该磁盘可用空间不足，请释放空间或更换安装位置。"
      ${Break}
    ${Case} 18021
      StrCpy $CheckText "同名文件与安装记录的摘要不一致。已停止；请保留这些文件，核对来源后再试。"
      ${Break}
    ${Case} 18022
      StrCpy $CheckText "文件被占用或无法核对，未能确认安装归属。请先退出占用程序，再重试。"
      ${Break}
    ${Default}
      StrCpy $CheckTag "INK-P08"
      StrCpy $CheckText "无法检查该路径。现有文件未修改。"
  ${EndSwitch}
FunctionEnd

Function ${Prefix}StopForCheck
  Call ${Prefix}ExplainCheck
  MessageBox MB_ICONSTOP|MB_OK "[$CheckTag] $CheckText$\r$\n$\r$\n位置：$PathChoice$\r$\n可按 Ctrl+C 复制此提示。未修改笔记。" /SD IDOK
  SetErrorLevel $CheckCode
  Quit
FunctionEnd
!macroend

!insertmacro Registration ""
!insertmacro Registration "un."
!insertmacro Preflight ""
!insertmacro Preflight "un."



Function VerifyInstalledFiles
  StrCpy $0 "$PathChoice"
  StrCpy $1 "post"
  System::Call 'kernel32::SetEnvironmentVariableW(w"INKSTONE_SETUP_PATH",w r0)i.r2'
  IntCmp $2 0 bad
  System::Call 'kernel32::SetEnvironmentVariableW(w"INKSTONE_SETUP_MODE",w r1)i.r2'
  IntCmp $2 0 bad
  ClearErrors
  ExecWait '"$PLUGINSDIR\InkstonePathCheck.exe"' $CheckCode
  IfErrors bad
  Call ClearPathInput
  Return
  bad:
  Call ClearPathInput
  StrCpy $CheckCode 18008
FunctionEnd
