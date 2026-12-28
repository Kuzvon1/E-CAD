; M12 T9, ADR 0071. electron-builder includes this file from buildResources into installer and uninstaller.
; Comments are ASCII on purpose.

; Runs after registerFileAssociations. The template writes the open command with an unquoted program path;
; the install directory contains the user name and may contain spaces.
!macro customInstall
  WriteRegStr SHELL_CONTEXT "Software\Classes\ECADStudio.Project\shell\open\command" "" '"$appExe" "%1"'
!macroend

; Runs before unregisterFileAssociations. Removes the two leftovers of the templates:
; the default value of .ecad (only while it still points to us) and the installer copy of the updater.
!macro customUnInstall
  Push $0
  Push $1

  ; Not while installing over an existing version (--updated): if that aborts, the old version keeps its association.
  ${IfNot} ${isUpdated}
    ReadRegStr $0 SHELL_CONTEXT "Software\Classes\.ecad" ""
    ${If} $0 == "ECADStudio.Project"
      DeleteRegValue SHELL_CONTEXT "Software\Classes\.ecad" ""
    ${EndIf}
    DeleteRegValue SHELL_CONTEXT "Software\Classes\.ecad\OpenWithProgids" "ECADStudio.Project"

    ; Remove the two keys only if nothing of anyone else is left. NSIS /ifempty would ignore values.
    !insertmacro ecadDeleteKeyIfEmpty "Software\Classes\.ecad\OpenWithProgids"
    !insertmacro ecadDeleteKeyIfEmpty "Software\Classes\.ecad"
  ${EndIf}

  Delete "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}"
  ; Not recursive: the directory stays if something else is in it.
  ${GetParent} "$LOCALAPPDATA\${APP_INSTALLER_STORE_FILE}" $0
  RMDir "$0"

  Pop $1
  Pop $0
!macroend

!macro ecadDeleteKeyIfEmpty KEY
  ClearErrors
  EnumRegValue $1 SHELL_CONTEXT "${KEY}" 0
  ${If} ${Errors}
    EnumRegKey $1 SHELL_CONTEXT "${KEY}" 0
    ${If} $1 == ""
      DeleteRegKey SHELL_CONTEXT "${KEY}"
    ${EndIf}
  ${EndIf}
!macroend
