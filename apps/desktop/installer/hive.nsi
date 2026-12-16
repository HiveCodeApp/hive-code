; One-click setup for the current Windows account. No administrator prompt.
; Built by scripts/installer.ts from a verified Windows build.
Unicode true
ManifestDPIAware true
; LZMA saves 45 MB but takes several minutes longer to build.
SetCompressor zlib
RequestExecutionLevel user

!include LogicLib.nsh
!include x64.nsh

!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Hive"

Name "Hive"
OutFile "${OUT}"
Icon "${ICON}"
UninstallIcon "${ICON}"
; Always this folder. Removal deletes it, so it must never be somebody's own folder.
InstallDir "$LOCALAPPDATA\Programs\Hive"
BrandingText "Hive ${VERSION}"
AutoCloseWindow true
ShowInstDetails nevershow
ShowUninstDetails nevershow

VIProductVersion "${NUMBER}.${BUILD}"
VIAddVersionKey "ProductName" "Hive"
VIAddVersionKey "FileDescription" "Hive Setup"
VIAddVersionKey "FileVersion" "${NUMBER}.${BUILD}"
VIAddVersionKey "ProductVersion" "${NUMBER}.${BUILD}"
VIAddVersionKey "LegalCopyright" "Hive Code contributors. Apache License 2.0"

Page instfiles
UninstPage uninstConfirm
UninstPage instfiles

; Windows refuses to open a running program for writing.
!macro CLOSED
  ${Do}
    ${IfNot} ${FileExists} "$INSTDIR\Hive.exe"
      ${ExitDo}
    ${EndIf}
    ClearErrors
    FileOpen $0 "$INSTDIR\Hive.exe" a
    ${IfNot} ${Errors}
      FileClose $0
      ${ExitDo}
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Hive is still open. Finish your work, quit Hive (check the system tray too), then choose Retry." /SD IDCANCEL IDRETRY +3
      SetErrorLevel 2
      Quit
  ${Loop}
!macroend

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "Hive needs 64-bit Windows." /SD IDOK
    SetErrorLevel 3
    Quit
  ${EndIf}
  ; Ignore /D= so setup and removal agree on the folder.
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Hive"
  !insertmacro CLOSED
FunctionEnd

Section
  SetOutPath "$INSTDIR"
  SetOverwrite on
  File /r "${APP}/*"
  WriteUninstaller "$INSTDIR\Uninstall Hive.exe"
  CreateShortcut "$SMPROGRAMS\Hive.lnk" "$INSTDIR\Hive.exe"
  CreateShortcut "$DESKTOP\Hive.lnk" "$INSTDIR\Hive.exe"
  WriteRegStr HKCU "${KEY}" "DisplayName" "Hive"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "Publisher" "Hive Code"
  WriteRegStr HKCU "${KEY}" "URLInfoAbout" "https://github.com/HiveCodeApp/hive-code"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\Hive.exe"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall Hive.exe"'
  WriteRegStr HKCU "${KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall Hive.exe" /S'
  WriteRegDWORD HKCU "${KEY}" "EstimatedSize" ${SIZE_KB}
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
SectionEnd

Function .onInstSuccess
  ${IfNot} ${Silent}
    Exec '"$INSTDIR\Hive.exe"'
  ${EndIf}
FunctionEnd

Function un.onInit
  ${If} $INSTDIR != "$LOCALAPPDATA\Programs\Hive"
    MessageBox MB_OK|MB_ICONSTOP "Hive was moved out of its install folder. Delete that folder yourself." /SD IDOK
    SetErrorLevel 4
    Quit
  ${EndIf}
  !insertmacro CLOSED
FunctionEnd

; Projects, chats and settings live in other folders and stay there.
Section "Uninstall"
  SetOutPath "$TEMP"
  RMDir /r "$INSTDIR"
  Delete "$SMPROGRAMS\Hive.lnk"
  Delete "$DESKTOP\Hive.lnk"
  DeleteRegKey HKCU "${KEY}"
SectionEnd
