// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import realFs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

let userData: string;
let failCopyAt: string | null = null;
let failRenameMatcher: ((from: string) => boolean) | null = null;
let failReaddirSyncAt: string | null = null;
let failRenameSyncFrom: string | null = null;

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
  const rename = async (from: string, to: string) => {
    if (failRenameMatcher !== null && failRenameMatcher(String(from))) {
      const err = new Error('resource busy or locked') as NodeJS.ErrnoException;
      err.code = 'EBUSY';
      throw err;
    }
    return actual.rename(from, to);
  };
  const copyFile = async (from: string, to: string) => {
    if (failCopyAt !== null && String(to).includes(failCopyAt)) {
      throw new Error('disk full');
    }
    return actual.copyFile(from, to);
  };
  const patched = { ...actual, rename, copyFile };
  return { ...patched, default: patched };
});
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const readdirSync = ((
    p: Parameters<typeof actual.readdirSync>[0],
    options?: Parameters<typeof actual.readdirSync>[1],
  ) => {
    if (failReaddirSyncAt !== null && String(p).startsWith(failReaddirSyncAt)) {
      const err = new Error('permission denied') as NodeJS.ErrnoException;
      err.code = 'EACCES';
      throw err;
    }
    return options === undefined ? actual.readdirSync(p) : actual.readdirSync(p, options);
  }) as typeof actual.readdirSync;
  const renameSync: typeof actual.renameSync = (from, to) => {
    const held =
      (failRenameSyncFrom !== null && String(from).startsWith(failRenameSyncFrom)) ||
      failRenameMatcher?.(String(from));
    if (held) {
      const err = new Error('resource busy or locked') as NodeJS.ErrnoException;
      err.code = 'EBUSY';
      throw err;
    }
    return actual.renameSync(from, to);
  };
  const patched = { ...actual, readdirSync, renameSync };
  return { ...patched, default: patched };
});

const { reloadDataRoot, DATA_DIR_ENV } = await import('../src/core/config/data-root');
const { applyDataRoot, recoverInterruptedMove } = await import('../src/core/config/data-root-move');

const exists = (p: string) =>
  realFs
    .lstat(p)
    .then(() => true)
    .catch(() => false);

let tmp: string;
let target: string;

async function createStrandedMove(): Promise<string> {
  await realFs.writeFile(path.join(userData, 'profiles.json'), '[{"id":"p1"}]');
  await realFs.writeFile(path.join(userData, 'settings.json'), '{"theme":"dark"}');
  await realFs.mkdir(target, { recursive: true });

  failRenameMatcher = (from) =>
    from === path.join(userData, 'settings.json') || from === path.join(target, 'profiles.json');
  failCopyAt = 'settings.json';
  await expect(applyDataRoot(target)).rejects.toThrow(/profiles\.json/);
  failRenameMatcher = null;
  failCopyAt = null;

  const markerName = (await realFs.readdir(userData)).find((n) => n !== 'settings.json');
  expect(markerName).toBeDefined();
  expect(await exists(path.join(userData, 'profiles.json'))).toBe(false);
  expect(await exists(path.join(target, 'profiles.json'))).toBe(true);
  return path.join(userData, markerName!);
}

beforeEach(async () => {
  tmp = await realFs.mkdtemp(path.join(os.tmpdir(), 'rf-recover-'));
  userData = path.join(tmp, 'userData');
  target = path.join(tmp, 'target');
  await realFs.mkdir(userData, { recursive: true });
  failCopyAt = null;
  failRenameMatcher = null;
  failReaddirSyncAt = null;
  failRenameSyncFrom = null;
  delete process.env[DATA_DIR_ENV];
  reloadDataRoot();
});

afterEach(async () => {
  failCopyAt = null;
  failRenameMatcher = null;
  failReaddirSyncAt = null;
  failRenameSyncFrom = null;
  delete process.env[DATA_DIR_ENV];
  reloadDataRoot();
  await realFs.rm(tmp, { recursive: true, force: true });
});

// Windows waits for what holds a file to let go before it gives up.
const PATIENCE = 20_000;

describe('recoverInterruptedMove with failures', () => {
  it(
    'keeps the move marker when the target directory cannot be read',
    async () => {
      const markerPath = await createStrandedMove();

      failReaddirSyncAt = target;
      recoverInterruptedMove(userData);
      failReaddirSyncAt = null;

      expect(await exists(markerPath)).toBe(true);
      expect(await exists(path.join(userData, 'profiles.json'))).toBe(false);
      expect(await exists(path.join(target, 'profiles.json'))).toBe(true);

      recoverInterruptedMove(userData);
      expect(await exists(path.join(userData, 'profiles.json'))).toBe(true);
      expect(await exists(markerPath)).toBe(false);
    },
    PATIENCE,
  );

  it(
    'keeps the move marker when a stranded entry cannot be renamed back',
    async () => {
      const markerPath = await createStrandedMove();

      failRenameSyncFrom = target;
      recoverInterruptedMove(userData);
      failRenameSyncFrom = null;

      expect(await exists(markerPath)).toBe(true);
      expect(await exists(path.join(userData, 'profiles.json'))).toBe(false);
      expect(await exists(path.join(target, 'profiles.json'))).toBe(true);

      recoverInterruptedMove(userData);
      expect(await exists(path.join(userData, 'profiles.json'))).toBe(true);
      expect(await exists(markerPath)).toBe(false);
    },
    PATIENCE,
  );
});
