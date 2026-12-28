// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import realFs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

let userData: string;
let failRemoveDirs: string[] = [];
let blockedMarkerPaths: string[] = [];
let failRmSyncUnder: string | null = null;

vi.mock('electron', () => ({
  app: { getPath: () => userData },
}));
vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/core/minecraft/game-launcher', () => ({
  isLaunchInProgress: () => false,
}));
vi.mock('../src/core/util/cancellation', () => ({
  hasActiveJobs: () => false,
}));
vi.mock('../src/core/config/program-location', () => ({
  installerFolder: () => null,
}));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const rm = async (
    p: Parameters<typeof actual.rm>[0],
    options?: Parameters<typeof actual.rm>[1],
  ) => {
    const targetPath = String(p);
    if (failRemoveDirs.some((dir) => targetPath.startsWith(`${dir}${path.sep}`))) {
      blockedMarkerPaths.push(targetPath);
      const err = new Error('permission denied') as NodeJS.ErrnoException;
      err.code = 'EACCES';
      throw err;
    }
    return actual.rm(p, options);
  };
  const patched = { ...actual, rm };
  return { ...patched, default: patched };
});
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const rmSync = (
    p: Parameters<typeof actual.rmSync>[0],
    options?: Parameters<typeof actual.rmSync>[1],
  ) => {
    const targetPath = String(p);
    if (failRmSyncUnder !== null && targetPath.startsWith(`${failRmSyncUnder}${path.sep}`)) {
      const err = new Error('permission denied') as NodeJS.ErrnoException;
      err.code = 'EACCES';
      throw err;
    }
    return actual.rmSync(p, options);
  };
  const patched = { ...actual, rmSync };
  return { ...patched, default: patched };
});

const { reloadDataRoot, DATA_DIR_ENV } = await import('../src/core/config/data-root');
const { applyDataRoot, recoverInterruptedMove } = await import('../src/core/config/data-root-move');

let tmp: string;

const exists = (p: string) =>
  realFs
    .lstat(p)
    .then(() => true)
    .catch(() => false);

async function seedLauncherData(root: string) {
  await realFs.mkdir(path.join(root, 'profiles', 'p1'), { recursive: true });
  await realFs.writeFile(path.join(root, 'profiles.json'), '[{"id":"p1"}]');
  await realFs.writeFile(path.join(root, 'settings.json'), '{"theme":"dark"}');
}

async function finishMoveLeavingMarkers() {
  await seedLauncherData(userData);
  const target = path.join(tmp, 'moved');
  failRemoveDirs = [userData, target];
  await applyDataRoot(target);
  failRemoveDirs = [];

  const targetMarker = blockedMarkerPaths.find((p) => path.dirname(p) === target);
  const sourceMarker = blockedMarkerPaths.find((p) => path.dirname(p) === userData);
  if (!targetMarker || !sourceMarker) {
    throw new Error('Expected applyDataRoot to leave both move markers behind');
  }
  return { target, targetMarker, sourceMarker };
}

beforeEach(async () => {
  tmp = await realFs.mkdtemp(path.join(os.tmpdir(), 'rf-data-root-recover-'));
  userData = path.join(tmp, 'userData');
  await realFs.mkdir(userData, { recursive: true });
  failRemoveDirs = [];
  blockedMarkerPaths = [];
  failRmSyncUnder = null;
  delete process.env[DATA_DIR_ENV];
  reloadDataRoot();
});

afterEach(async () => {
  failRemoveDirs = [];
  failRmSyncUnder = null;
  delete process.env[DATA_DIR_ENV];
  reloadDataRoot();
  await realFs.rm(tmp, { recursive: true, force: true });
});

describe('recoverInterruptedMove', () => {
  it('removes its own marker and does not throw when the old directory marker cannot be removed', async () => {
    const { target, targetMarker, sourceMarker } = await finishMoveLeavingMarkers();
    expect(await exists(targetMarker)).toBe(true);
    expect(await exists(sourceMarker)).toBe(true);

    failRmSyncUnder = userData;
    expect(() => recoverInterruptedMove(target)).not.toThrow();
    expect(await exists(targetMarker)).toBe(false);
    expect(await exists(sourceMarker)).toBe(true);
  });

  it('removes both markers when the old directory is writable', async () => {
    const { target, targetMarker, sourceMarker } = await finishMoveLeavingMarkers();
    expect(await exists(targetMarker)).toBe(true);
    expect(await exists(sourceMarker)).toBe(true);

    expect(() => recoverInterruptedMove(target)).not.toThrow();
    expect(await exists(targetMarker)).toBe(false);
    expect(await exists(sourceMarker)).toBe(false);
  });
});
