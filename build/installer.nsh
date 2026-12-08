; Raven Forge — custom NSIS behaviour: where the launcher installs, and what an
; uninstall does with the player's data.
;
; electron-builder picks this file up on its own, because it is named
; installer.nsh and sits in `directories.buildResources`. There is deliberately
; no key for it in electron-builder.config.js — adding one would only restate
; the default and give a second place to keep in sync. It is included at the
; very top of both the installer and the uninstaller script.

; ── The install folder ──────────────────────────────────────────────────────
;
; electron-builder names the folder after the product — "Raven Forge Launcher",
; spaces and all — for any installer that offers a choice of directory, and
; after the package only for a one-click one. The launcher's data lives in a
; folder named after the package (src/core/config/app-home.ts), with no spaces
; for the sake of the game and the mods that are started from inside it; the
; program goes in a folder of the same name, so that there is one name to
; recognise and none of them needs quoting.
;
; APP_FILENAME is the single lever: the default directory, the "add a folder of
; our own if the chosen one is not it" rule on the directory page, and the
; uninstaller's idea of where the app data is are all spelled with it. It
; arrives as a command-line define, hence the !undef.
;
; APP_PRODUCT_FILENAME is what the template calls the *other* of the two names
; when they differ, and its uninstaller clears app data under both. Defining it
; here keeps that true, which is what removes the old-named data folder of an
; install that was never started after updating.
!undef APP_FILENAME
!define APP_FILENAME "${APP_PACKAGE_NAME}"
!ifndef APP_PRODUCT_FILENAME
  !define APP_PRODUCT_FILENAME "${PRODUCT_FILENAME}"
!endif

; An install made by an older build sits in "…\Raven Forge Launcher", and the
; registry says so, so that is the folder the installer proposes.
;
; An update leaves it there. Updates run silently, no page is shown and none of
; this runs, and moving a working install out from under its shortcuts is not
; something to do without anybody asking.
;
; Run by hand, the installer puts this version in the same place under the new
; name. Left alone the old name would do worse than stay: the step after the
; directory page checks that the folder carries the app's name and, finding the
; old spelling, appends the new — installing into
; "…\Raven Forge Launcher\raven-forge-launcher". The previous copy is removed
; from where it was by the installer's own handling of an existing install,
; which goes by the registry and not by this variable.
!macro ravenForgeInstallFolder
  StrLen $R0 "\${APP_PRODUCT_FILENAME}"
  StrCpy $R1 $INSTDIR "" -$R0
  ${If} $R1 == "\${APP_PRODUCT_FILENAME}"
    StrLen $R2 $INSTDIR
    IntOp $R2 $R2 - $R0
    StrCpy $R1 $INSTDIR $R2
    StrCpy $INSTDIR "$R1\${APP_FILENAME}"
  ${EndIf}
!macroend

; It has to happen here, between the directory page and the copying, and not
; when the installer starts: the "for whom" page sets the folder from the
; registry again as it is left, which undoes anything settled before it. A page
; with nothing on it — the function names the folder and skips itself.
;
; That alone left the directory page showing one folder and the installer
; using another: the old name was on the page, and the new one was settled
; after the page had been left. So the page is put right as well. NSIS calls
; `.onVerifyInstDir` with whatever its field holds — when the page opens, and
; at every change, a browse or a keystroke — and a folder that ends in the old
; name is written back into the field under the new one, which is what the
; installer then reads. The field is found by its id in the page's dialog
; (1019, NSIS's own directory box); on any other page there is no such control
; and nothing is sent.
;
; Not when the installer runs silently. It is asked about the folder then too,
; once, and an update must stay where it is.
;
; Both live in this macro because it is the one place the template gives that
; is in the installer only and comes after its includes.
;
; The page with nothing on it has one thing to show after all: that the folder
; chosen is the one the data is in. The program cannot share it — see "The data
; and the program's folder" below. It is shown with its way on taken away, so
; the only way out of it is back to the folder page. A folder that has the
; program in it as well is an install that already shares one, and that one is
; put right here, at the last step before anything is removed.
!macro customPageAfterChangeDir
  Page custom ravenForgeNameInstallFolder
  Function ravenForgeNameInstallFolder
    !insertmacro ravenForgeInstallFolder

    ; Where the program will really go: the step after this page adds the
    ; app's name to a folder that does not carry it.
    ${StrContains} $R3 "${APP_FILENAME}" $INSTDIR
    ${If} $R3 == ""
      StrCpy $R3 "$INSTDIR\${APP_FILENAME}"
    ${Else}
      StrCpy $R3 $INSTDIR
    ${EndIf}

    !insertmacro ravenForgeHoldsData "$R3"
    ${If} $R4 == "1"
    ${AndIfNot} ${FileExists} "$R3\${APP_EXECUTABLE_FILENAME}"
      ${If} $LANGUAGE == 1045
        !insertmacro MUI_HEADER_TEXT "W tym folderze są dane launchera" "Wybierz dla programu inny folder."
        StrCpy $R8 "W folderze$\r$\n$R3$\r$\nsą dane Raven Forge: profile, światy i mody.$\r$\n$\r$\nProgramu nie można zainstalować w tym samym folderze. Aktualizacja usuwa wszystko, co jest w folderze programu, więc dane zostałyby skasowane razem z nim.$\r$\n$\r$\nWróć i wybierz inny folder."
      ${Else}
        !insertmacro MUI_HEADER_TEXT "This folder holds the launcher's data" "Choose another folder for the program."
        StrCpy $R8 "The folder$\r$\n$R3$\r$\nholds Raven Forge data: profiles, worlds and mods.$\r$\n$\r$\nThe program cannot be installed into the same folder. An update removes everything in the program's folder, so the data would be deleted with it.$\r$\n$\r$\nGo back and choose another folder."
      ${EndIf}
      nsDialogs::Create 1018
      Pop $R5
      ${NSD_CreateLabel} 0 0 100% 100% "$R8"
      Pop $R5
      GetDlgItem $R5 $HWNDPARENT 1
      EnableWindow $R5 0
      nsDialogs::Show
    ${Else}
      !insertmacro ravenForgeDataOutOfProgram
      Abort
    ${EndIf}
  FunctionEnd

  Function .onVerifyInstDir
    ${IfNot} ${Silent}
      Push $R0
      Push $R1
      Push $R2
      Push $R3
      StrCpy $R3 $INSTDIR
      !insertmacro ravenForgeInstallFolder
      ${If} $INSTDIR != $R3
        FindWindow $R3 "#32770" "" $HWNDPARENT
        GetDlgItem $R3 $R3 1019
        SendMessage $R3 ${WM_SETTEXT} 0 "STR:$INSTDIR"
      ${EndIf}
      Pop $R3
      Pop $R2
      Pop $R1
      Pop $R0
    ${EndIf}
  FunctionEnd
!macroend

; ── The player's data on uninstall ──────────────────────────────────────────
;
; Why this exists: a profile carries its own .minecraft — mods, worlds, resource
; packs — next to the Minecraft assets and the Java runtime downloaded for it,
; so the data directory is routinely several gigabytes. electron-builder's own
; lever, `deleteAppDataOnUninstall`, is all or nothing: leave it off and all of
; that stays behind with nothing on screen saying where, turn it on and someone
; uninstalling to fix a broken install loses every world they ever built.
; Neither is a decision to make silently on a player's behalf, so we ask.
;
; Since the data directory became movable (Settings → Data → Move…), where it
; is can no longer be assumed. `data-root.txt` names it, one line of text, and
; stays in the launcher's folder under %APPDATA% whatever the data does — see
; src/core/config/data-root.ts, which writes it for exactly this reader.
; Without following it the dialog below would name a folder the data is not in
; and then promise to delete it.

; Reads the moved data directory into $R9, or "" when the data never moved.
;
; The pointer is UTF-16LE: the plain `FileRead` decodes in the machine's ANSI
; code page, and a path with a letter outside it — "D:\Gry\Świat" — came back as
; a folder that does not exist. An install that predates that has a pointer in
; the old-named folder, written as UTF-8 by a build that knew no better; it is
; read the old way, which is right for every path that old way ever got right.
;
; This only works in an installer compiled on Windows, which is where the
; packaging and release jobs compile it. The Linux makensis that comes with
; electron-builder's NSIS (3.0.4.1) compiles `FileReadUTF16LE` into something
; the installer does not run: the read comes back empty, no error is raised,
; and the uninstaller behaves as though the data had never moved.
;
; Registers: $R3-$R9 only. $R0-$R2 are left alone because the stock uninstall
; section uses them either side of where this macro is inserted, and the
; trailing newline is stripped by hand rather than with `${TrimNewLines}` —
; that lives in TextFunc.nsh, which electron-builder's template does not
; include, and pulling it in would mean the `un.` function dance for one trim.
;
; $R3 comes back as the pointer that was read, for the one reader that writes
; it again.
!macro readRavenForgeDataRoot
  StrCpy $R9 ""
  StrCpy $R3 "$APPDATA\${APP_PRODUCT_FILENAME}\data-root.txt"
  ${If} ${FileExists} "$APPDATA\${APP_FILENAME}\data-root.txt"
    StrCpy $R3 "$APPDATA\${APP_FILENAME}\data-root.txt"
    ClearErrors
    FileOpen $R5 "$APPDATA\${APP_FILENAME}\data-root.txt" r
    ${IfNot} ${Errors}
      FileReadUTF16LE $R5 $R9
      FileClose $R5
    ${EndIf}
    ; The byte-order mark, where the read did not already step over it.
    StrCpy $R4 $R9 1
    ${If} $R4 == "${U+FEFF}"
      StrCpy $R9 $R9 "" 1
    ${EndIf}
  ${ElseIf} ${FileExists} "$APPDATA\${APP_PRODUCT_FILENAME}\data-root.txt"
    ClearErrors
    FileOpen $R5 "$APPDATA\${APP_PRODUCT_FILENAME}\data-root.txt" r
    ${IfNot} ${Errors}
      FileRead $R5 $R9
      FileClose $R5
    ${EndIf}
  ${EndIf}

  rfTrimPointer:
  StrCpy $R4 $R9 1 -1
  ${If} $R4 == "$\n"
  ${OrIf} $R4 == "$\r"
  ${OrIf} $R4 == " "
  ${OrIf} $R4 == "$\t"
    StrCpy $R9 $R9 -1
    Goto rfTrimPointer
  ${EndIf}

  ; Anything shorter than `C:\x` is not a directory somebody moved gigabytes
  ; into. A truncated read or a hand-edited file must not be acted on.
  StrLen $R4 $R9
  ${If} $R4 < 4
    StrCpy $R9 ""
  ${ElseIfNot} ${FileExists} "$R9\*.*"
    StrCpy $R9 ""
  ${EndIf}

  ; And what is there has to be the launcher's data, by the same three signs
  ; the launcher itself goes by (`usable` in src/core/config/data-root.ts). The
  ; deleting below is by name, and `cache`, `logs` and `profiles` are names
  ; other programs use too: a pointer that had come to name some other folder
  ; must not have them taken out of it.
  ${If} $R9 != ""
  ${AndIfNot} ${FileExists} "$R9\settings.json"
  ${AndIfNot} ${FileExists} "$R9\profiles.json"
  ${AndIfNot} ${FileExists} "$R9\profiles\*.*"
    StrCpy $R9 ""
  ${EndIf}
!macroend

; ── The data and the program's folder ───────────────────────────────────────
;
; The program's folder is the installer's from the top down. An update runs the
; uninstaller of the version it replaces, and that removes the folder with
; everything in it, not only what an installer put there; an uninstall does
; the same, whatever was answered about keeping the data. So the data must
; never be in that folder, and there were two ways for it to get there:
;
;   - "Move…" in the launcher took the program's folder, or one inside it, for
;     the data. The next update deleted every profile and every world, and the
;     launcher came back up on an empty default folder.
;   - The installer took the folder the data is in for the program. The two
;     were named alike, so a player who gave both the same D:\Games had them in
;     one folder, and the uninstaller then asked whether to keep the data, was
;     told yes, and deleted it with the program.
;
; The launcher refuses the first now (`installerFolder` in
; src/core/config/program-location.ts) and names its data folder for the data.
; The installer refuses the second, on a page of its own and when it runs
; without pages. What is left is an install that is in that state already, and
; its data is moved out before anything is removed: to a folder beside the
; program's, named as the launcher would name it, and the pointer is written
; to say so.

; "1" in $R4 when DIR holds the launcher's data, by the same three signs as
; `usable` in src/core/config/data-root.ts.
!macro ravenForgeHoldsData DIR
  StrCpy $R4 ""
  ${If} ${FileExists} "${DIR}\settings.json"
  ${OrIf} ${FileExists} "${DIR}\profiles.json"
  ${OrIf} ${FileExists} "${DIR}\profiles\*.*"
    StrCpy $R4 "1"
  ${EndIf}
!macroend

; "1" in $R5 when the data folder in $R9 is the folder in $R8 or is inside it.
!macro ravenForgeDataIsIn
  StrCpy $R5 ""
  ${If} $R8 != ""
    StrLen $R7 $R8
    StrCpy $R6 $R9 $R7
    ${If} $R6 == $R8
      StrCpy $R6 $R9 1 $R7
      ${If} $R6 == ""
      ${OrIf} $R6 == "\"
        StrCpy $R5 "1"
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend

; One of the data's entries from $R9 to $R6, unless one before it would not
; go: $R4 then names the one that would not.
!macro ravenForgeCarry NAME
  ${If} $R4 == ""
  ${AndIf} ${FileExists} "$R9\${NAME}"
    ClearErrors
    Rename "$R9\${NAME}" "$R6\${NAME}"
    ${If} ${Errors}
      StrCpy $R4 "${NAME}"
    ${EndIf}
  ${EndIf}
!macroend

!macro ravenForgeCarryBack NAME
  ${If} ${FileExists} "$R6\${NAME}"
    Rename "$R6\${NAME}" "$R9\${NAME}"
  ${EndIf}
!macroend

; Moves the data out of the folder the installed program is in, when that is
; where it is.
;
; Entry by entry, by the names in MOVABLE_NAMES in
; src/core/config/data-root-move.ts, because the data folder may be the
; program's folder itself and not one inside it. All of them or none: an entry
; that will not go — the game still running out of it is the likely reason —
; is waited for, ten seconds in all, and after that the ones that went are put
; back and the installer stops before it has removed anything. The folder
; beside the program's is on the same disk, so nothing is copied.
;
; The program's folder is the one the registry names, which is the one the old
; version's uninstaller empties. Not $INSTDIR: on the folder page that may
; have been changed to somewhere else.
;
; Registers $R3-$R9, as the macro above that reads the pointer.
!macro ravenForgeDataOutOfProgram
  ${if} $installMode == "all"
    SetShellVarContext current
  ${endif}

  !insertmacro readRavenForgeDataRoot
  ${If} $R9 != ""
    ReadRegStr $R8 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    !insertmacro ravenForgeDataIsIn
    ${If} $R5 == ""
      ReadRegStr $R8 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
      !insertmacro ravenForgeDataIsIn
    ${EndIf}

    ${If} $R5 == "1"
      ; Beside the program's folder, under the first name that is free.
      ${GetParent} $R8 $R7
      StrCpy $R6 "$R7\${APP_FILENAME}-data"
      StrCpy $R5 1
      ${DoWhile} ${FileExists} "$R6"
        IntOp $R5 $R5 + 1
        StrCpy $R6 "$R7\${APP_FILENAME}-data-$R5"
      ${Loop}

      StrCpy $R5 0
      ${Do}
        StrCpy $R4 ""
        CreateDirectory "$R6"
        !insertmacro ravenForgeCarry "settings.json"
        !insertmacro ravenForgeCarry "profiles.json"
        !insertmacro ravenForgeCarry "auth.json"
        !insertmacro ravenForgeCarry "profiles"
        !insertmacro ravenForgeCarry "loaders"
        !insertmacro ravenForgeCarry "java"
        !insertmacro ravenForgeCarry "cache"
        !insertmacro ravenForgeCarry "logs"
        !insertmacro ravenForgeCarry "crash-reports"

        ; The pointer last: until it says otherwise the launcher looks where
        ; it always did, which is where everything is put back on a failure.
        ${If} $R4 == ""
          ClearErrors
          FileOpen $R7 "$R3" w
          ${If} ${Errors}
            StrCpy $R4 "data-root.txt"
          ${Else}
            FileWriteUTF16LE /BOM $R7 "$R6$\r$\n"
            FileClose $R7
          ${EndIf}
        ${EndIf}
        ${If} $R4 == ""
          ${ExitDo}
        ${EndIf}

        !insertmacro ravenForgeCarryBack "settings.json"
        !insertmacro ravenForgeCarryBack "profiles.json"
        !insertmacro ravenForgeCarryBack "auth.json"
        !insertmacro ravenForgeCarryBack "profiles"
        !insertmacro ravenForgeCarryBack "loaders"
        !insertmacro ravenForgeCarryBack "java"
        !insertmacro ravenForgeCarryBack "cache"
        !insertmacro ravenForgeCarryBack "logs"
        !insertmacro ravenForgeCarryBack "crash-reports"
        RMDir "$R6"

        IntOp $R5 $R5 + 1
        ${If} $R5 >= 10
          ${ExitDo}
        ${EndIf}
        Sleep 1000
      ${Loop}

      ${If} $R4 != ""
        ${If} $LANGUAGE == 1045
          StrCpy $R8 "Dane Raven Forge są w folderze programu:$\r$\n$R9$\r$\n$\r$\nInstalator usuwa ten folder w całości, więc najpierw trzeba je z niego przenieść, a to się nie udało ($R4). Najczęściej dlatego, że gra albo launcher jeszcze działa.$\r$\n$\r$\nNic nie zostało zmienione. Zamknij grę i launcher, a potem uruchom instalator ponownie."
        ${Else}
          StrCpy $R8 "The Raven Forge data is in the program's folder:$\r$\n$R9$\r$\n$\r$\nThe installer removes that folder whole, so the data has to be moved out of it first, and that did not work ($R4). The usual reason is that the game or the launcher is still running.$\r$\n$\r$\nNothing was changed. Close the game and the launcher, then run the installer again."
        ${EndIf}
        MessageBox MB_OK|MB_ICONEXCLAMATION $R8 /SD IDOK
        SetErrorLevel 2
        Quit
      ${EndIf}

      ; State files that were set aside as unreadable go along. What is left
      ; of a data folder that was inside the program's is removed if that
      ; emptied it; the program's own folder is not this macro's to remove.
      CopyFiles /SILENT "$R9\*.json.broken-*" "$R6"
      Delete "$R9\*.json.broken-*"
      Delete "$R9\.raven-forge-moving"
      ${If} $R9 != $R8
        RMDir "$R9"
      ${EndIf}
    ${EndIf}
  ${EndIf}

  ${if} $installMode == "all"
    SetShellVarContext all
  ${endif}
!macroend

; Run without its pages — which is how an update runs it — the installer has
; no page to do either thing on, and does them as it starts: the data is moved
; out of the folder that is about to be emptied, and a folder that holds the
; data and no program is not installed into.
!macro customInit
  ${If} ${Silent}
    !insertmacro ravenForgeDataOutOfProgram
    !insertmacro ravenForgeHoldsData "$INSTDIR"
    ${If} $R4 == "1"
    ${AndIfNot} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      SetErrorLevel 2
      Quit
    ${EndIf}
  ${EndIf}
!macroend

; Deletes the launcher's data from a folder the player chose, and nothing else
; in it.
;
; Entry by entry, by name, and then the folder itself only if that left it
; empty. This used to be `RMDir /r` on whatever the pointer named — and the
; pointer names whatever was picked in the "Move…" dialog, which the launcher
; then used as it stood. Pointed at D:\Games, "delete the launcher's data"
; deleted D:\Games. The launcher now makes a folder of its own inside a folder
; that holds other things, but an install moved before that fix may still be
; pointing at one, and this is the half that makes sure it does not matter.
;
; The names are the ones in MOVABLE_NAMES in src/core/config/data-root-move.ts,
; plus the state files that were set aside as unreadable and the marker of a
; move that never finished.
!macro deleteRavenForgeData DIR
  Delete "${DIR}\settings.json"
  Delete "${DIR}\settings.json.broken-*"
  Delete "${DIR}\profiles.json"
  Delete "${DIR}\profiles.json.broken-*"
  Delete "${DIR}\auth.json"
  Delete "${DIR}\auth.json.broken-*"
  Delete "${DIR}\.raven-forge-moving"
  RMDir /r "${DIR}\profiles"
  RMDir /r "${DIR}\loaders"
  RMDir /r "${DIR}\java"
  RMDir /r "${DIR}\cache"
  RMDir /r "${DIR}\logs"
  RMDir /r "${DIR}\crash-reports"
  RMDir "${DIR}"
!macroend

; Lays a folder's path out for the question below: $R3 in, $R4 out.
;
; Windows gives a question a narrow box, a little over fifty letters to the
; line whatever the screen, and a line that is too long for it is cut wherever
; the room runs out. A path has no spaces to be cut at, so the data folder's
; came out as "…\raven-forge-launch" with "er" under it for anybody whose user
; name has more than a handful of letters. It is cut here instead, after a
; backslash, into lines of at most RAVEN_FORGE_PATH_LINE characters — few
; enough to fit when the letters are wide ones. The folder under %APPDATA%
; comes out as "C:\Users\<name>\AppData\Roaming\" and its own name beneath.
;
; Not after the backslash of "C:\" or of "\\server", which would leave three
; characters on a line by themselves; and a single name that is longer than a
; line is left as it is, for Windows to cut.
;
; Registers $R4-$R8, all free where this is inserted: the flags have been read
; by then, and the question's text is put together after it. Not $R9, which
; every one of electron-builder's flag tests writes to.
!define RAVEN_FORGE_PATH_LINE 46

!macro layOutRavenForgePath
  StrCpy $R4 ""
  StrCpy $R5 $R3

  rfNextLine:
  StrLen $R8 $R5
  IntCmp $R8 ${RAVEN_FORGE_PATH_LINE} rfLastLine rfLastLine 0

  ; The last backslash that still leaves the line short enough.
  StrCpy $R6 ${RAVEN_FORGE_PATH_LINE}
  rfSeekBackslash:
  IntOp $R6 $R6 - 1
  IntCmp $R6 3 0 rfLastLine 0
  StrCpy $R7 $R5 1 $R6
  StrCmp $R7 "\" 0 rfSeekBackslash

  IntOp $R6 $R6 + 1
  StrCpy $R7 $R5 $R6
  StrCpy $R4 "$R4$R7$\r$\n"
  StrCpy $R5 $R5 "" $R6
  Goto rfNextLine

  rfLastLine:
  StrCpy $R4 "$R4$R5"
!macroend

!macro customUnInstall
  ; Electron writes to the *user's* AppData even when the app was installed for
  ; all users, and for such an install the template has the shell context set
  ; to "all" by now — so $APPDATA would be ProgramData, the pointer would not
  ; be found there, and the question below would name the wrong folder. The
  ; context is put back at the end of this macro.
  ${if} $installMode == "all"
    SetShellVarContext current
  ${endif}

  ; Where the data went, in a variable of its own and not in the register the
  ; macro hands it back in. electron-builder writes a test for each of its
  ; command-line flags — `${isUpdated}` is one — and every one of them leaves
  ; its answer in $R9: "true" or "false". The path used to be kept there across
  ; `${isUpdated}` below, so from the first build that followed a move the
  ; question named a folder called `false`, for everybody, and a folder the
  ; data had been moved to was never deleted when the answer was "delete".
  Var /GLOBAL ravenForgeDataRoot
  !insertmacro readRavenForgeDataRoot
  StrCpy $ravenForgeDataRoot $R9

  ; `--delete-app-data` is what the docs give people for a silent uninstall that
  ; removes the data, and the stock template's own handling of it only knows
  ; about %APPDATA%. The moved folder is the part that is actually large, so it
  ; has to be honoured here or the flag quietly does a fraction of its job.
  ${GetParameters} $R7
  ClearErrors
  ${GetOptions} $R7 "--delete-app-data" $R6
  ${IfNot} ${Errors}
  ${AndIf} $ravenForgeDataRoot != ""
    !insertmacro deleteRavenForgeData "$ravenForgeDataRoot"
  ${EndIf}

  ; Two paths must never see a dialog. An auto-update runs this uninstaller as
  ; `/S --updated`, and the data is precisely what has to survive it; any other
  ; silent uninstall has no window to click a modal box in and would hang on
  ; one. Passing `--delete-app-data` still works in both cases — the stock
  ; template handles that flag further down the section, untouched by this.
  ${IfNot} ${Silent}
  ${AndIfNot} ${isUpdated}
    ; The path the message quotes is the one the data is really in, so the
    ; sentence stays true after a move and the "delete" button keeps its word.
    ${If} $ravenForgeDataRoot != ""
      StrCpy $R3 "$ravenForgeDataRoot"
    ${ElseIf} ${FileExists} "$APPDATA\${APP_FILENAME}\*.*"
      StrCpy $R3 "$APPDATA\${APP_FILENAME}"
    ${Else}
      ; Installed by an older build and never started since: the data is still
      ; under the old name.
      StrCpy $R3 "$APPDATA\${APP_PRODUCT_FILENAME}"
    ${EndIf}
    !insertmacro layOutRavenForgePath

    ; NSIS resolves a LangString with no entry for the running language to an
    ; *empty* string, and electron-builder bundles 26 installer languages with
    ; more listed as todo — so a translation table here would eventually show
    ; somebody a blank dialog with two buttons. Choosing the text by hand
    ; cannot fail that way: anything that is not Polish gets English.
    ${If} $LANGUAGE == 1045
      StrCpy $R8 "Zachować dane Raven Forge?$\r$\n$\r$\nProfile, mody, światy, pobrane pliki Minecrafta i środowiska Java znajdują się w:$\r$\n$R4$\r$\n$\r$\nPotrafią zajmować kilka gigabajtów, ale dzięki nim ponowna instalacja zastaje wszystko na swoim miejscu.$\r$\n$\r$\nTak — zachowaj je.$\r$\nNie — usuń bezpowrotnie."
    ${Else}
      StrCpy $R8 "Keep your Raven Forge data?$\r$\n$\r$\nProfiles, mods, worlds, downloaded Minecraft files and Java runtimes live in:$\r$\n$R4$\r$\n$\r$\nThat is often several gigabytes, and keeping it means a reinstall finds everything where you left it.$\r$\n$\r$\nYes — keep them.$\r$\nNo — delete them permanently."
    ${EndIf}

    MessageBox MB_YESNO|MB_ICONQUESTION $R8 IDYES keepRavenForgeData

      ; The moved directory first: it holds everything the dialog just listed,
      ; and it is the one the block below would not reach.
      ${If} $ravenForgeDataRoot != ""
        !insertmacro deleteRavenForgeData "$ravenForgeDataRoot"
      ${EndIf}

      ; The launcher's own folder under %APPDATA%, by both the names it has
      ; had. These are the launcher's from the top down — nobody picked them —
      ; so they go whole. After a move they hold only the pointer and the
      ; embedded browser's files.
      RMDir /r "$APPDATA\${APP_FILENAME}"
      RMDir /r "$APPDATA\${APP_PRODUCT_FILENAME}"

    keepRavenForgeData:
  ${EndIf}

  ; electron-updater's download cache — `updaterCacheDirName` in app-update.yml,
  ; which electron-builder derives from package.json `name`. The installer puts
  ; a whole copy of itself there to work out later updates from, a hundred
  ; megabytes of it, and nothing else ever clears it. It goes with the program
  ; whatever was answered above: it is the installer's own and none of the
  ; player's files, and it used to be what "keep my data" left behind on a
  ; machine the launcher was no longer on.
  ;
  ; Not when this is an update. The old version's uninstaller is run for one as
  ; well — by the updater, and by an installer started by hand over an existing
  ; install — and the folder then holds the installer that is running.
  ${IfNot} ${isUpdated}
    RMDir /r "$LOCALAPPDATA\${APP_PACKAGE_NAME}-updater"
  ${EndIf}

  ${if} $installMode == "all"
    SetShellVarContext all
  ${endif}
!macroend
