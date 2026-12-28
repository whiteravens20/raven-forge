// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import realFs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * A move that failed, tried again.
 *
 * Windows refuses to rename a folder something has a file open in, on the way
 * there and on the way back. What was renamed across and cannot be put back is
 * then in the new folder alone, and the player is told where it is. The next
 * thing they do is press the button once more.
 */

let userData: string;
/** What something else has open: it can be neither renamed nor copied. */
let held: string[] = [];

const refuseHeld = (from: string) => {
  if (!held.includes(from)) return;
  throw Object.assign(new Error(`EBUSY: resource busy or locked, '${from}'`), { code: 'EBUSY' });
};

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
    refuseHeld(from);
    return actual.rename(from, to);
  };
  const copyFile = async (from: string, to: string) => {
    refuseHeld(from);
    return actual.copyFile(from, to);
  };
  const patched = { ...actual, rename, copyFile };
  return { ...patched, default: patched };
});
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const renameSync = (from: string, to: string) => {
    refuseHeld(from);
    actual.renameSync(from, to);
  };
  const patched = { ...actual, renameSync };
  return { ...patched, default: patched };
});

const { dataRoot, reloadDataRoot } = await import('../src/core/config/data-root');
const { applyDataRoot } = await import('../src/core/config/data-root-move');

let tmp: string;
const world = path.join('profiles', 'p1', '.minecraft', 'saves', 'World', 'level.dat');

beforeEach(async () => {
  tmp = await realFs.mkdtemp(path.join(os.tmpdir(), 'rf-move-again-'));
  userData = path.join(tmp, 'userData');
  held = [];
  await realFs.mkdir(path.dirname(path.join(userData, world)), { recursive: true });
  await realFs.writeFile(path.join(userData, world), 'a world');
  await realFs.writeFile(path.join(userData, 'profiles.json'), '[{"id":"p1"}]');
  await realFs.writeFile(path.join(userData, 'settings.json'), '{"theme":"dark"}');
  reloadDataRoot();
});

afterEach(async () => {
  reloadDataRoot();
  await realFs.rm(tmp, { recursive: true, force: true });
});

/** A first try that fails with the profiles stranded in the folder it was going to. */
async function strandProfiles(target: string): Promise<void> {
  // The settings cannot be carried, which stops the move, and by then
  // something has a file of the profiles open at the new place.
  held = [path.join(userData, 'settings.json'), path.join(target, 'profiles')];
  await expect(applyDataRoot(target)).rejects.toThrow(/could not be put back.*: profiles$/);
}

// Windows waits for what holds a file to let go before it gives up.
const PATIENCE = 20_000;

describe('a move that is tried again', () => {
  it(
    'carries the rest across, and keeps what the first try could not put back',
    async () => {
      const target = path.join(tmp, 'games');
      await strandProfiles(target);

      // Whatever it was has let go.
      held = [];
      await applyDataRoot(target);

      reloadDataRoot();
      expect(dataRoot()).toBe(target);
      expect(await realFs.readFile(path.join(target, 'settings.json'), 'utf-8')).toBe(
        '{"theme":"dark"}',
      );
      expect(await realFs.readdir(target)).toContain('profiles');
      expect(await realFs.readFile(path.join(target, world), 'utf-8')).toBe('a world');
    },
    PATIENCE,
  );

  it(
    'moves and deletes nothing while the rest is still held, wherever it is to go',
    async () => {
      const target = path.join(tmp, 'games');
      await strandProfiles(target);

      held = [path.join(target, 'profiles')];
      for (const next of [target, path.join(tmp, 'elsewhere')]) {
        await expect(applyDataRoot(next)).rejects.toThrow(
          `could not be brought back: ${path.join(target, 'profiles')}`,
        );
      }

      expect(await realFs.readFile(path.join(target, world), 'utf-8')).toBe('a world');
      expect(await realFs.readFile(path.join(userData, 'settings.json'), 'utf-8')).toBe(
        '{"theme":"dark"}',
      );
      expect(dataRoot()).toBe(userData);
    },
    PATIENCE,
  );

  it(
    'brings a world back into a profile that was started again in the meantime',
    async () => {
      const target = path.join(tmp, 'games');
      await strandProfiles(target);

      // The launcher makes its folders at every start, and a game makes its own.
      const again = path.join(userData, 'profiles', 'p1', '.minecraft');
      await realFs.mkdir(path.join(again, 'saves'), { recursive: true });
      await realFs.writeFile(path.join(again, 'options.txt'), 'the ones in use');
      await realFs.writeFile(
        path.join(target, 'profiles', 'p1', '.minecraft', 'options.txt'),
        'old',
      );

      held = [];
      await applyDataRoot(target);

      expect(await realFs.readFile(path.join(target, world), 'utf-8')).toBe('a world');
      expect(
        await realFs.readFile(
          path.join(target, 'profiles', 'p1', '.minecraft', 'options.txt'),
          'utf-8',
        ),
      ).toBe('the ones in use');
    },
    PATIENCE,
  );
});
