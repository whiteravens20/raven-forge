// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import path from 'node:path';
import { app } from 'electron';

/**
 * Where the program itself is. An AppImage is one file that mounts itself
 * somewhere temporary, so the file is the honest answer there.
 */
export function programLocation(): string {
  if (process.env.APPIMAGE) return process.env.APPIMAGE;
  return app.isPackaged ? path.dirname(app.getPath('exe')) : app.getAppPath();
}

/**
 * The folder Windows' installer keeps the program in, or null where there is
 * no such folder.
 *
 * That folder is the installer's from the top down. An update runs the old
 * version's uninstaller, which removes the folder with everything in it and
 * not only what an installer put there, and an uninstall does the same
 * whatever is answered about keeping the data. Data moved into it was gone at
 * the next update: every profile and every world, and the launcher came back
 * up on an empty default folder.
 *
 * Only a packaged Windows build has one. The `.deb`'s folder is root's, where
 * nothing can be moved to anyway, an AppImage is a file, and a launcher run
 * from source has no installer.
 *
 * Taken as arguments so that it can be asked on a machine that is not Windows.
 */
export function installerFolderFor(
  packaged: boolean,
  platform: NodeJS.Platform,
  exe: string,
): string | null {
  if (!packaged || platform !== 'win32') return null;
  return path.dirname(exe);
}

export function installerFolder(): string | null {
  return installerFolderFor(app.isPackaged, process.platform, app.getPath('exe'));
}
