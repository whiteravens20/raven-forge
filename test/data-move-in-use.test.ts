// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import realFs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

let userData: string;
let launching = false;
let jobs = false;
let onStatfs: (() => void) | null = null;

vi.mock('electron', () => ({
  app: { getPath: () => userData },
}));
vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/core/minecraft/game-launcher', () => ({
  isLaunchInProgress: () => launching,
}));
vi.mock('../src/core/util/cancellation', () => ({
  hasActiveJobs: () => jobs,
}));
vi.mock('../src/core/config/program-location', () => ({
  installerFolder: () => null,
}));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const statfs = async (p: string) => {
    onStatfs?.();
    onStatfs = null;
    return actual.statfs(p);
  };
  const patched = { ...actual, statfs };
  return { ...patched, default: patched };
});

const { dataRoot, reloadDataRoot, DATA_DIR_ENV } = await import('../src/core/config/data-root');
const { applyDataRoot, isMovingDataRoot } = await import('../src/core/config/data-root-move');

let tmp: string;

async function seedLauncherData(root: string) {
  await realFs.mkdir(path.join(root, 'profiles', 'p1', '.minecraft', 'mods'), { recursive: true });
  await realFs.writeFile(path.join(root, 'profiles.json'), '[{"id":"p1"}]');
  await realFs.writeFile(path.join(root, 'settings.json'), '{"theme":"dark"}');
  await realFs.writeFile(path.join(root, 'auth.json'), '{"accounts":[]}', { mode: 0o600 });
}

const exists = (p: string) =>
  realFs
    .lstat(p)
    .then(() => true)
    .catch(() => false);

beforeEach(async () => {
  tmp = await realFs.mkdtemp(path.join(os.tmpdir(), 'rf-data-root-apply-'));
  userData = path.join(tmp, 'userData');
  await realFs.mkdir(userData, { recursive: true });
  await seedLauncherData(userData);
  launching = false;
  jobs = false;
  onStatfs = null;
  delete process.env[DATA_DIR_ENV];
  reloadDataRoot();
});

afterEach(async () => {
  delete process.env[DATA_DIR_ENV];
  reloadDataRoot();
  await realFs.rm(tmp, { recursive: true, force: true });
});

describe('applyDataRoot re-checks active work after survey', () => {
  it('refuses to move when a game launch starts while survey is running', async () => {
    const target = path.join(tmp, 'target');
    await realFs.mkdir(target, { recursive: true });

    onStatfs = () => {
      launching = true;
    };

    await expect(applyDataRoot(target)).rejects.toThrow(/gameRunning/);
    expect(isMovingDataRoot()).toBe(false);
    expect(dataRoot()).toBe(userData);
    expect(await exists(path.join(target, 'profiles.json'))).toBe(false);
    expect(await exists(path.join(userData, 'profiles.json'))).toBe(true);
  });

  it('refuses to move when a download starts while survey is running', async () => {
    const target = path.join(tmp, 'target');
    await realFs.mkdir(target, { recursive: true });

    onStatfs = () => {
      jobs = true;
    };

    await expect(applyDataRoot(target)).rejects.toThrow(/gameRunning/);
    expect(isMovingDataRoot()).toBe(false);
    expect(dataRoot()).toBe(userData);
    expect(await exists(path.join(target, 'profiles.json'))).toBe(false);
    expect(await exists(path.join(userData, 'profiles.json'))).toBe(true);
  });

  it('moves the data directory when no launch or download is active', async () => {
    const target = path.join(tmp, 'target');
    await realFs.mkdir(target, { recursive: true });

    const result = await applyDataRoot(target);
    expect(result.target).toBe(target);
    expect(isMovingDataRoot()).toBe(false);
    expect(dataRoot()).toBe(target);
    expect(await exists(path.join(target, 'profiles.json'))).toBe(true);
  });
});
