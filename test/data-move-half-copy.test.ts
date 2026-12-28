// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import realFs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * A copy that stopped half-way and could not be cleared away again.
 *
 * To another drive the data is copied. When that fails, what had arrived is
 * removed, and on Windows an antivirus that is still reading it can refuse. The
 * mark of the move is what tells such a rest from a folder somebody used before.
 */

let userData: string;
/** The file that no longer fits on the other drive. */
let doesNotFit: string | null = null;
/** What cannot be removed for now. */
let held: string[] = [];

const failure = (code: string, what: string) =>
  Object.assign(new Error(`${code}: ${what}`), { code });

vi.mock('electron', () => ({ app: { getPath: () => userData } }));
vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/core/minecraft/game-launcher', () => ({ isLaunchInProgress: () => false }));
vi.mock('../src/core/util/cancellation', () => ({ hasActiveJobs: () => false }));
vi.mock('../src/core/config/program-location', () => ({ installerFolder: () => null }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const rename = async (from: string, to: string) => {
    // Another drive, as far as a rename can tell.
    if (path.dirname(from) === userData && path.dirname(to) !== userData) {
      throw failure('EXDEV', 'cross-device link not permitted');
    }
    return actual.rename(from, to);
  };
  const copyFile = async (from: string, to: string) => {
    if (from === doesNotFit) throw failure('ENOSPC', 'no space left on device');
    return actual.copyFile(from, to);
  };
  const rm = async (target: string, options?: Parameters<typeof actual.rm>[1]) => {
    if (held.includes(target)) throw failure('EBUSY', 'resource busy or locked');
    return actual.rm(target, options);
  };
  const patched = { ...actual, rename, copyFile, rm };
  return { ...patched, default: patched };
});

const { dataRoot, reloadDataRoot } = await import('../src/core/config/data-root');
const { applyDataRoot } = await import('../src/core/config/data-root-move');

let tmp: string;
const worldOf = (profile: string) =>
  path.join('profiles', profile, '.minecraft', 'saves', 'World', 'level.dat');

beforeEach(async () => {
  tmp = await realFs.mkdtemp(path.join(os.tmpdir(), 'rf-half-copy-'));
  userData = path.join(tmp, 'userData');
  doesNotFit = null;
  held = [];
  for (const profile of ['p1', 'p2']) {
    const world = path.join(userData, worldOf(profile));
    await realFs.mkdir(path.dirname(world), { recursive: true });
    await realFs.writeFile(world, `the world of ${profile}`);
  }
  await realFs.writeFile(path.join(userData, 'profiles.json'), '[{"id":"p1"},{"id":"p2"}]');
  reloadDataRoot();
});

afterEach(async () => {
  reloadDataRoot();
  await realFs.rm(tmp, { recursive: true, force: true });
});

describe('half a copy that a failed move could not clear away', () => {
  it('is not taken for the data when the move is tried again', async () => {
    const target = path.join(tmp, 'games');
    doesNotFit = path.join(userData, worldOf('p2'));
    held = [path.join(target, 'profiles')];
    await expect(applyDataRoot(target)).rejects.toThrow(/Nothing was moved/);

    // There is room now, and nobody reads there any more.
    doesNotFit = null;
    held = [];
    await applyDataRoot(target);

    reloadDataRoot();
    expect(dataRoot()).toBe(target);
    for (const profile of ['p1', 'p2']) {
      await expect(realFs.readFile(path.join(target, worldOf(profile)), 'utf-8')).resolves.toBe(
        `the world of ${profile}`,
      );
    }
  });
});
