; What Shelfworn knows of the discs (folders chosen, index, pictures brought) is asked about when it
; goes. The music is never touched. Without anybody to answer, or when a new version takes its place, it stays.
LangString forgetAll 1033 "Also delete what Shelfworn knows of your discs?$\r$\n$\r$\nYour music stays as it is. If you install Shelfworn again, it will read it again."
LangString forgetAll 3082 "¿Borrar también lo que Shelfworn sabe de tus discos?$\r$\n$\r$\nTu música queda como está. Si volvés a instalar Shelfworn, la va a leer de nuevo."
!macro customUnInstall
  ${ifNot} ${isUpdated}
    MessageBox MB_YESNO|MB_ICONQUESTION|MB_DEFBUTTON2 "$(forgetAll)" /SD IDNO IDNO keep
      RMDir /r "$LOCALAPPDATA\Shelfworn"
    keep:
  ${endIf}
!macroend
