// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import path from 'node:path';
import { log } from '../../main/logger';
import { paths } from '../config/paths';
import { writeJsonAtomic } from '../util/atomic-file';
import { serializeByKey } from '../util/serialize';
import { storedInstalledSchema } from '../../shared/validators';
import type { InstalledMod } from '../../shared/ipc-types';

/**
 * `installed.lock` — what a profile's `mods/` directory is supposed to contain.
 *
 * Read and written by the manifest sync, by hand-installs from the Modrinth
 * browser and by the update check, which is why it lives on its own: all three
 * have to agree on where a jar is and what identifies it, and a second copy of
 * these four functions is a second set of rules to keep in step.
 */

/** The files already said, this session, to hold something that is not an entry. */
const saidAbout = new Set<string>();

function sayOnce(file: string, what: string): void {
  if (saidAbout.has(file)) return;
  saidAbout.add(file);
  log.warn(`${file}: ${what}`);
}

/**
 * Read a list of installed files — `installed.lock`, or one of the two kept
 * the same way for shaders and resource packs — an entry at a time.
 *
 * A file that is absent or will not parse means "nothing installed", and so
 * does one that parses to something other than a list: handed on as it was, an
 * object where the list should be failed every operation on the profile's mods
 * with `find is not a function`. An entry that is not one is left out, and the
 * log says which by its place in the file.
 *
 * A file that is there and cannot be read is none of these, and is thrown.
 * Windows refuses to read one while a backup or an antivirus has it open. Taken
 * for empty, the list was written over by the next change with the one entry
 * that change was about, and the mods stayed in the folder on no list at all.
 *
 * Left out and not kept, unlike an entry of the profile list. A profile that
 * cannot be read may be the only record of the worlds in its folder; an entry
 * here records a file that is still in its folder, and that a sync, or adding
 * the file again, puts back on the list.
 */
export async function readInstalledList(file: string): Promise<InstalledMod[]> {
  let raw: string;
  try {
    raw = await fs.readFile(file, 'utf-8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    return [];
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    sayOnce(file, 'not a list of installed files, and read as an empty one');
    return [];
  }

  const entries: InstalledMod[] = [];
  const leftOut: number[] = [];
  for (const [index, entry] of parsed.entries()) {
    const read = storedInstalledSchema.safeParse(entry);
    if (read.success) entries.push(read.data);
    else leftOut.push(index + 1);
  }
  if (leftOut.length > 0) {
    sayOnce(file, `not an installed file, and left out of the list — entry ${leftOut.join(', ')}`);
  }
  return entries;
}

export async function readLockFile(profileId: string): Promise<InstalledMod[]> {
  // Resolved here and not inside the reader's `try`, deliberately. A file that
  // is absent or will not parse means "nothing installed" and is a normal
  // state; an id that is not a path component means somebody sent one that was
  // never a profile, and answering that with an empty list would hide it
  // behind a plausible reply.
  return readInstalledList(paths.profileLockFile(profileId));
}

async function writeLockFile(profileId: string, mods: InstalledMod[]): Promise<void> {
  await writeJsonAtomic(paths.profileLockFile(profileId), mods);
}

/**
 * Read `installed.lock`, change it, and write it back with nothing in between.
 *
 * The counterpart to `mutateProfiles`, and absent for exactly as long as this
 * file has existed. Every writer here is a read-modify-write with `await`s in
 * the middle — a download, a hash, a round trip to Modrinth — and they overlap
 * in ordinary use: a pack sync running while the player installs a mod by hand,
 * or an update check finishing after a toggle.
 *
 * Losing one of the two writes was not the worst of it. `writeFileAtomic` named
 * its temporary file after the process id alone, so two writes from *this*
 * process opened the same temporary file and interleaved their bytes into it
 * before renaming the result into place — and a lock file that will not parse
 * reads as "nothing installed", with every jar still sitting in `mods/`.
 *
 * The array handed to `mutate` is the current contents and is written back
 * afterwards; mutate it in place, as with `mutateProfiles`.
 */
export function mutateLockFile<T>(
  profileId: string,
  mutate: (mods: InstalledMod[]) => T | Promise<T>,
): Promise<T> {
  return serializeByKey(paths.profileLockFile(profileId), async () => {
    const mods = await readLockFile(profileId);
    const result = await mutate(mods);
    await writeLockFile(profileId, mods);
    return result;
  });
}

/**
 * Where a mod's jar sits, which depends on whether it is switched on.
 *
 * Switching a mod off renames its file rather than deleting it, so every piece
 * of code that goes looking for one has to ask the lock file first. Nothing did
 * during a sync, and the cost was quiet: the check looked for `<name>.jar`,
 * found only `<name>.jar.disabled`, called the mod missing and downloaded it
 * again — leaving both files in `mods/`. The game loads by extension, so a mod
 * the launcher showed as off was loaded anyway, on every sync, for as long as
 * the profile followed a pack.
 */
export function modFilePath(modsDir: string, fileName: string, enabled: boolean): string {
  return path.join(modsDir, enabled ? fileName : `${fileName}.disabled`);
}

/**
 * Whether two file names are the same file in one of a profile's folders.
 *
 * Asked before deleting "the file this one replaces", because the answer is
 * sometimes yes. An author republishes under the name they used last time, and
 * on Windows `Mod.jar` and `mod.jar` are one file whatever the strings say —
 * and deleting the old name then deletes the build that was just downloaded.
 */
export function isSameModFile(a: string, b: string): boolean {
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}
