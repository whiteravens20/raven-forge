# Uninstalling Raven Forge

Removing the launcher and removing your data are two separate things, and on
every platform they stay separate unless you say otherwise. Worlds, mods and the
Java runtimes the launcher downloaded add up to several gigabytes, so this page
says exactly what goes and what stays.

**Log out first if you signed in with Microsoft.** Deleting files does not touch
the OS keychain — see [Tokens in the keychain](#tokens-in-the-keychain) at the
bottom. It is the one thing no uninstaller on any platform will clean up for you.

---

## Where the data lives

The launcher has a folder of its own, and that is where the data is too —
unless you moved your data, or chose the program's directory in the Windows
installer, in which case the data is in `raven-forge-launcher-data` beside the
program's folder:

| Platform | The launcher folder                                  |
| -------- | ---------------------------------------------------- |
| Windows  | `%APPDATA%\raven-forge-launcher`                     |
| Linux    | `~/.config/raven-forge-launcher`                     |
| macOS    | `~/Library/Application Support/raven-forge-launcher` |

It holds everything: `settings.json`, `profiles.json`, one folder per profile
with its `.minecraft`, the downloaded Minecraft assets, the mod loaders, the
Java runtimes, the log and the crash reports. [PRIVACY.md](PRIVACY.md) breaks
it down file by file.

Versions up to 0.7.1 called it `Raven Forge Launcher`. A newer version renames
it the first time it starts, so an install that was updated and never started
since still has the old name.

**Settings → Data** lists every folder the launcher uses with a button that
opens it, so you never have to find one by hand — as long as the launcher is
still installed. Look there before you uninstall if you plan to keep anything.

**Settings → Data → Move…** puts the data anywhere you like, as long as a program can be started from there — Java runs out of it, so a FAT32 drive is refused — and as long as it is not the folder the program is installed in on Windows, which an update and an uninstall both remove with everything in it. All of it goes —
the log and the crash reports included — and two things stay in the launcher
folder: `browser/`, the embedded browser's own storage, and `data-root.txt`,
one line naming where the data went. Moving changes nothing on Linux, where
nothing removes your data in the first place — see the Debian section for why.
On Windows the uninstaller follows the move: it reads `data-root.txt`, so both
the folder it shows you and the folder it deletes are the real ones.

Two smaller things live outside it:

| Path                                                                                                     | What it is                                                                                              |
| -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `%LOCALAPPDATA%\raven-forge-launcher-updater` (Windows), `~/.cache/raven-forge-launcher-updater` (Linux) | The auto-updater's download cache. Holds a full installer, so it is not small. Safe to delete any time. |
| OS keychain, service `com.ravenforge.launcher`                                                           | Microsoft refresh tokens and Minecraft session tokens. See below.                                       |

---

## Windows

The uninstaller — **Settings → Apps**, or `Uninstall Raven Forge Launcher.exe`
in the install folder (by default `%LOCALAPPDATA%\Programs\raven-forge-launcher`,
or `…\Programs\Raven Forge Launcher` for an install first made by 0.7.1 or
older, unless you chose another one during setup) — asks one question:

> **Keep your Raven Forge data?**
> Profiles, mods, worlds, downloaded Minecraft files and Java runtimes live in:
> `%APPDATA%\raven-forge-launcher`

If you moved the data folder, the path in that message is the one you moved it
to — the uninstaller reads `data-root.txt` before it asks.

- **Yes** — the program is removed, the data is left exactly as it is. Install
  Raven Forge again later and every profile, world and setting is back where it
  was; a reinstall reads the same folder and does not reset it.
- **No** — the data is deleted, along with the launcher folder in `%APPDATA%`.
  There is no undo and it does not go through the Recycle Bin.

  In a folder you moved the data to, the uninstaller deletes the launcher's own
  entries by name — `profiles`, `loaders`, `java`, `cache`, `logs`,
  `crash-reports`, `settings.json`, `profiles.json` and `auth.json` — and then
  the folder itself only if that left it empty. Anything else you keep there is
  not touched.

Either way the program files, the Start menu and desktop shortcuts, the registry
entries and the updater's download cache go.

The uninstaller of versions 0.6.0 to 0.7.1 gets two things wrong here. The
question names the folder as `false`, whatever it is; and if you had moved your
data, **No** deletes the launcher folder in `%APPDATA%` and leaves the folder
you moved the data to as it was — delete that one by hand. It also leaves the
updater's download cache behind when the answer is **Yes**. Updating the
launcher first puts all three right, because the uninstaller is replaced with
the program.

Two cases skip the question deliberately:

- **An auto-update.** It runs the uninstaller silently to replace the old
  version, and your data is precisely what has to survive that.
- **A silent uninstall** (`uninstall.exe /S`), which has no window to show a
  dialog in. Add `--delete-app-data` if you want the data gone in that case:

  ```
  "%LOCALAPPDATA%\Programs\raven-forge-launcher\Uninstall Raven Forge Launcher.exe" /S --delete-app-data
  ```

  That flag reaches a moved data folder as well.

## Linux — .deb

```bash
sudo apt remove raven-forge-launcher
```

This removes `/opt/raven-forge-launcher` — `/opt/Raven Forge Launcher`, where
the package is an older one — the `/usr/bin` symlink, the desktop entry and the
AppArmor profile. **Your data folder is not touched, and `apt
purge` does not touch it either.** That is not an oversight: a Debian package is
not allowed to delete files in a user's home directory, because a package is
installed once for a machine while the data belongs to each account separately.

To remove the data as well — and, if you moved it, the folder you moved it to:

```bash
rm -rf ~/.config/raven-forge-launcher ~/.cache/raven-forge-launcher-updater
```

## Linux — AppImage

There is no uninstaller: the AppImage is a single file, so delete it. Your data
folder stays, and the command above removes it.

If you let the file integrate itself into your menu (or use `appimaged` /
AppImageLauncher), a menu entry is left behind pointing at a file that no longer
exists. The generated name varies by integrator, so match on the contents rather
than guessing at it:

```bash
grep -rl 'Raven Forge' ~/.local/share/applications/ | xargs -r rm
```

The matching icon is dropped somewhere under `~/.local/share/icons/` with the
same generated name, and is harmless if you leave it.

## macOS

Not applicable yet — there is no macOS build. The path in the table above is
what one would use, and is already what the launcher would pick.

---

## Tokens in the keychain

Signing in with Microsoft stores the refresh token and the Minecraft session
token in the OS keychain — Credential Manager on Windows, GNOME Keyring or
KWallet on Linux — under the service name `com.ravenforge.launcher`. They are
deliberately not in the data folder, which is why **deleting files does not
remove them**.

The clean way is to log out on the Accounts page **before** uninstalling: that
deletes the keychain entries and clears what the sign-in window kept. If the
launcher is already gone, open your keychain manager and delete the
`com.ravenforge.launcher` entries by hand.

Whatever you do locally, you can also revoke the launcher's access to your
Microsoft account at <https://account.live.com/consent/Manage>. That works from
any machine and does not need the launcher installed.

---

## Nothing on our side

There is no account to close and no server-side copy to request the deletion of.
The launcher stores everything on your machine and sends us nothing — see
[PRIVACY.md](PRIVACY.md).
