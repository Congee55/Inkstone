; A single native Win32 window, in the existing read-only Go helper.
; NSIS alone owns installation, rollback and removal. An unnamed mapping
; and two auto-reset events form a per-process session. No path is put in
; a command line, named pipe, temporary reply file or window message.
Var WMap
Var WView
Var WPush
Var WReply
Var WProcess
Var WWait
Var WKind
Var WDesktop
Var WResponse
Var WStatus
Var WText
Var WStep
Var WFailure
Var WNotice

!macro WizardFunctions Prefix
Function ${Prefix}BeginWizard
  IfSilent 0 interactive
  !insertmacro AcquireApp
  ${If} $AppLock == ""
    SetErrorLevel 32
    Quit
  ${EndIf}
  Return
  interactive:
  StrCpy $WKind 1
  !if "${Prefix}" == "un."
    StrCpy $WKind 4
    StrCpy $WDesktop 0
  !else
    ${If} $AppOwned = 1
      StrCpy $WKind 2
      ${If} $OldVersion == "${VERSION}"
        StrCpy $WKind 3
      ${EndIf}
    ${EndIf}
    StrCpy $WDesktop $WantDesktop
    ${If} ${FileExists} "${DESKLINK}"
      StrCpy $WDesktop 2
      StrCpy $LinkFile "${DESKLINK}"
      Call CheckLink
      ${If} $LinkOwned = 1
        StrCpy $WDesktop 3
      ${EndIf}
    ${EndIf}
  !endif
  ; A regular, non-inheritable mapping, accessible only by duplicating
  ; from the actual current parent process. The UI monitors its lifetime.
  System::Call 'kernel32::CreateFileMappingW(p -1,p0,i4,i0,i4096,p0)p.r0'
  StrCpy $WMap $0
  ${If} $WMap P= 0
    Goto broken
  ${EndIf}
  System::Call 'kernel32::MapViewOfFile(p $WMap,i6,i0,i0,p4096)p.r0'
  StrCpy $WView $0
  System::Call 'kernel32::CreateEventW(p0,i0,i0,p0)p.r0'
  StrCpy $WPush $0
  System::Call 'kernel32::CreateEventW(p0,i0,i0,p0)p.r0'
  StrCpy $WReply $0
  ${If} $WView P= 0
  ${OrIf} $WPush P= 0
  ${OrIf} $WReply P= 0
    Goto broken
  ${EndIf}
  ; STARTUPINFOW and PROCESS_INFORMATION for the mandatory amd64 target.
  System::Call '*(i104,&v100)p.r2'
  System::Call '*(p0,p0,i0,i0)p.r3'
  ${If} $2 P= 0
  ${OrIf} $3 P= 0
    Goto broken
  ${EndIf}
  StrCpy $0 "$PLUGINSDIR\InkstonePathCheck.exe"
  StrCpy $1 '"$0" --inkstone-wizard $WMap $WPush $WReply'
  System::Call 'kernel32::CreateProcessW(w r0,w r1,p0,p0,i0,i0,p0,p0,p r2,p r3)i.r4'
  System::Free $2
  StrCmp $4 1 0 broken
  System::Call '*$3(p.r0,p.r1,i,i)'
  System::Free $3
  StrCpy $WProcess $0
  System::Call 'kernel32::CloseHandle(p r1)'
  System::Call '*(p $WReply,p $WProcess)p.r0'
  StrCpy $WWait $0
  ${If} $WWait P= 0
    Goto broken
  ${EndIf}
  StrCpy $WStatus 0
  StrCpy $WStep $WDesktop
  StrCpy $WText ""
  retry:
  Call ${Prefix}Exchange
  StrCmp $WResponse 2 cancel
  StrCmp $WResponse 1 0 broken
  !insertmacro AcquireApp
  ${If} $AppLock == ""
    StrCpy $WStatus 5
    Goto retry
  ${EndIf}
  ; Only a validated click can authorize this operation. Never take an
  ; uninstall or upgrade destination from the companion process.
  System::Call '*$WView(i,i .r0,i,i,&w256 .r1)'
  !if "${Prefix}" == ""
    StrCpy $WantDesktop 0
    ${If} $0 == 1
      StrCpy $WantDesktop 1
    ${EndIf}
    ${If} $WKind = 1
      StrCpy $PathChoice $1
      StrCpy $INSTDIR $PathChoice
    ${EndIf}
    Call CheckTarget
  !else
    Call un.CheckTarget
  !endif
  ${If} $CheckCode <> 0
    Call ${Prefix}ExplainCheck
    StrCpy $WText "[$CheckTag] $CheckText"
    StrCpy $WStatus 5
    Goto retry
  ${EndIf}
  Return
  cancel:
    Call ${Prefix}EndWizard
    SetErrorLevel 1
    Quit
  broken:
    MessageBox MB_ICONSTOP|MB_OK "[INK-W01] 无法启动或保持本机安装向导。未授权写入。请重新解压安装包并重试。" /SD IDOK
    SetErrorLevel 18025
    Quit
FunctionEnd

Function ${Prefix}Exchange
  ; The first and final requests wait for the user, never a countdown.
  ; Intermediate updates must be acknowledged or the observer is detached.
  StrCpy $WResponse 0
  StrCmp $WProcess "" done
  StrCpy $0 $PathChoice
  StrCpy $1 "${VERSION}"
  StrCpy $2 $OldVersion
  StrCpy $3 $WText
  System::Call '*$WView(i $WStatus,i $WKind,i $WStep,i ${SIZE_KB},&w256 r0,&w64 r1,&w64 r2,&w512 r3)'
  System::Call 'kernel32::SetEvent(p $WPush)i.r4'
  StrCmp $4 1 0 lost
  StrCpy $4 -1
  StrCmp $WStatus 1 0 +2
  StrCpy $4 30000
  System::Call 'kernel32::WaitForMultipleObjects(i2,p $WWait,i0,i r4)i.r5'
  StrCmp $5 0 0 lost
  System::Call '*$WView(i.r0)'
  StrCpy $WResponse $0
  Return
  lost:
    StrCpy $WFailure 1
  done:
FunctionEnd

Function ${Prefix}EndWizard
  StrCmp $WProcess "" done
  System::Call 'kernel32::WaitForSingleObject(p $WProcess,i5000)'
  System::Call 'kernel32::CloseHandle(p $WProcess)'
  System::Call 'kernel32::CloseHandle(p $WReply)'
  System::Call 'kernel32::CloseHandle(p $WPush)'
  System::Call 'kernel32::UnmapViewOfFile(p $WView)'
  System::Call 'kernel32::CloseHandle(p $WMap)'
  System::Free $WWait
  StrCpy $WProcess ""
  done:
FunctionEnd

Function ${Prefix}ReportFailure
  StrCmp $WProcess "" fallback
  StrCmp $WFailure 1 fallback
  StrCpy $WStatus 3
  Call ${Prefix}Exchange
  Call ${Prefix}EndWizard
  StrCmp $WResponse 2 done
  fallback:
    ; /S stays silent. A failed interactive renderer must not imply success.
    StrCmp $WFailure 1 0 silent
    MessageBox MB_ICONSTOP|MB_OK "$WText"
    Return
  silent:
    MessageBox MB_ICONSTOP|MB_OK "$WText" /SD IDOK
  done:
FunctionEnd

Function ${Prefix}FinishWizard
  StrCmp $WProcess "" done
  StrCmp $WFailure 1 lost
  StrCpy $WStatus 2
  StrCpy $WText ""
  ${If} $WNotice != ""
    StrCpy $WStatus 4
    StrCpy $WText $WNotice
  ${EndIf}
  Call ${Prefix}Exchange
  Call ${Prefix}EndWizard
  StrCmp $WResponse 2 done
  !if "${Prefix}" == ""
    StrCmp $WResponse 3 0 lost
    StrCmp $WNotice "" 0 lost
    Call CheckTarget
    ${If} $CheckCode = 0
      Call UnlockApplication
      ClearErrors
      Exec '"$INSTDIR\Inkstone.exe"'
      IfErrors 0 done
    ${EndIf}
    MessageBox MB_ICONEXCLAMATION|MB_OK "未能验证或启动砚记。请检查安装位置，或从开始菜单重试。"
    Return
  !endif
  lost:
    SetErrorLevel 18025
    MessageBox MB_ICONEXCLAMATION|MB_OK "[INK-W01] 界面连接中断。请在 Windows 已安装的应用中核对结果。$WNotice"
  done:
FunctionEnd
!macroend

!macro Progress Prefix Step Text
  ${If} $WProcess != ""
  ${AndIf} $WFailure != 1
    StrCpy $WStep ${Step}
    StrCpy $WText "${Text}"
    StrCpy $WStatus 1
    Call ${Prefix}Exchange
    ${If} $WResponse != 4
      StrCpy $WFailure 1
    ${EndIf}
  ${EndIf}
!macroend
!insertmacro WizardFunctions ""
!insertmacro WizardFunctions "un."
