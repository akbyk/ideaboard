; Removes the "Start with Windows" entry when the app is uninstalled.
; Installing a new version runs the old uninstaller silently; the entry is kept then.
!macro customUnInstall
  ${ifNot} ${Silent}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "dev.alaz.ideaboard"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "dev.alaz.ideaboard"
  ${endIf}
!macroend
