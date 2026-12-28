// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import path from 'node:path';

/**
 * Resolve `relative` under `baseDir` and refuse if the real destination would
 * fall outside it — including via a symlink planted anywhere along the path.
 *
 * Two checks, because they catch different things. The logical one — that
 * `path.relative` stays inside — refuses a `../` in the name. It cannot see the
 * other case: a component that reads as contained but is a symlink pointing out
 * of the tree, so a writer following it lands wherever the link says. For that
 * the parent directory is created and then resolved with `realpath`, and the
 * resolved parent must still sit under the resolved base. Comparing the two
 * *resolved* paths means a symlink in the prefix they share — a `/tmp` that is
 * really `/private/tmp`, say — cancels out instead of reading as an escape.
 *
 * This secures the path down to the parent; the final component is left to an
 * `O_NOFOLLOW` open (see `applyOverrides`) or `downloadToFile({ noFollow })`, so
 * a symlink sitting exactly where the file goes is refused rather than followed.
 *
 * @returns the absolute destination, its parent created and proven contained
 */
export async function resolveWithin(baseDir: string, relative: string): Promise<string> {
  const dest = containedPath(baseDir, relative);

  const parent = path.dirname(dest);
  await fs.mkdir(parent, { recursive: true });
  const [realParent, realBase] = await Promise.all([fs.realpath(parent), fs.realpath(baseDir)]);
  if (leavesTheTree(path.relative(realBase, realParent))) {
    throw new Error(`Refusing to follow a symlink out of the target directory: ${relative}`);
  }

  return dest;
}

/**
 * `relative` under `baseDir`, refused when it names a place that is not.
 *
 * The first of {@link resolveWithin}'s two checks, by itself, and touching
 * nothing: no folder made, no link followed. It is for the trees the launcher
 * keeps for itself — its libraries, its asset indexes — where nobody else has
 * put a link, and where the path is one of several hundred asked about before
 * every launch. Those paths come out of a version profile, and a loader's
 * profile is whatever the loader's server sent: joined on as they came, a
 * library "at" `../../x` was fetched to wherever that led.
 *
 * @returns the absolute destination
 */
export function containedPath(baseDir: string, relative: string): string {
  const dest = path.resolve(baseDir, relative);
  const rel = path.relative(baseDir, dest);
  if (rel === '' || leavesTheTree(rel)) {
    throw new Error(`Refusing to write outside the target directory: ${relative}`);
  }
  return dest;
}

/**
 * Whether what sits at `file` is a link to somewhere else. Nothing there at
 * all is not one.
 *
 * Asked wherever a file is about to be replaced and the open itself cannot be
 * told to refuse a link: Windows has no `O_NOFOLLOW`.
 */
export async function isSymlink(file: string): Promise<boolean> {
  try {
    return (await fs.lstat(file)).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * A relative path the way Windows takes it: for comparing two, and for telling what
 * one is by its name.
 *
 * Case does not count there. What follows a colon names a part of the file before it,
 * and dots and spaces at the end of a name are dropped.
 */
export function asWindowsReads(relative: string): string {
  return relative
    .split('/')
    .map((name) => {
      const [file] = name.split(':', 1);
      let end = file.length;
      while (end > 0 && '. '.includes(file[end - 1])) end--;
      return file.slice(0, end).toLowerCase();
    })
    .join('/');
}

/**
 * Whether a relative path climbs out of where it starts.
 *
 * By its first component, not by its first two characters: `..cache/x.json` is
 * a folder with an odd name inside the tree, and a pack that ships one is
 * entitled to have it written.
 */
function leavesTheTree(rel: string): boolean {
  return rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel);
}
