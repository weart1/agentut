; The person decides if the data goes away together with the app. An update never asks and never erases.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    IfSilent done
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "Delete the data of Agentut on this computer too? The list of changes in files goes with it, so you won't be able to undo them. Your account and purchases stay." IDNO done
    SetShellVarContext current
    RMDir /r "$LOCALAPPDATA\Agentut"
    RMDir /r "$LOCALAPPDATA\com.digitaldemons.agentut"
    done:
  ${EndIf}
!macroend
