// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import realFs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

let userData: string;
/** Nothing can be written at this path, nor beside it under a name that begins with it. */
let failWriteAt: string | null = null;

const refuseWrite = (file: unknown) => {
  if (failWriteAt === null || !String(file).startsWith(failWriteAt)) return;
  throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
};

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
  const writeFile = async (...args: Parameters<typeof actual.writeFile>) => {
    refuseWrite(args[0]);
    return actual.writeFile(...args);
  };
  const open = async (...args: Parameters<typeof actual.open>) => {
    refuseWrite(args[0]);
    return actual.open(...args);
  };
  const patched = { ...actual, writeFile, open };
  return { ...patched, default: patched };
});

const { dataRoot, dataRootPointerFile, reloadDataRoot } =
  await import('../src/core/config/data-root');
const { applyDataRoot } = await import('../src/core/config/data-root-move');

let tmp: string;

async function seedLauncherData(root: string) {
  await realFs.mkdir(path.join(root, 'profiles', 'p1', '.minecraft', 'mods'), { recursive: true });
  await realFs.writeFile(path.join(root, 'profiles.json'), '[{"id":"p1"}]');
  await realFs.writeFile(path.join(root, 'settings.json'), '{"theme":"dark"}');
  await realFs.writeFile(path.join(root, 'auth.json'), '{"accounts":[]}', { mode: 0o600 });
  await realFs.writeFile(
    path.join(root, 'profiles', 'p1', '.minecraft', 'mods', 'a.jar'),
    'x'.repeat(64),
  );
  await realFs.mkdir(path.join(root, 'java', 'jre-25'), { recursive: true });
  await realFs.writeFile(path.join(root, 'java', 'jre-25', 'bin'), 'y'.repeat(32));
  await realFs.mkdir(path.join(root, 'logs'), { recursive: true });
  await realFs.writeFile(path.join(root, 'logs', 'main.log'), 'log');
  await realFs.mkdir(path.join(root, 'crash-reports'), { recursive: true });
}

const exists = (p: string) =>
  realFs
    .lstat(p)
    .then(() => true)
    .catch(() => false);
const list = async (dir: string) => (await realFs.readdir(dir)).sort();

beforeEach(async () => {
  tmp = await realFs.mkdtemp(path.join(os.tmpdir(), 'rf-data-root-move-'));
  userData = path.join(tmp, 'userData');
  await realFs.mkdir(userData, { recursive: true });
  failWriteAt = null;
  reloadDataRoot();
});

afterEach(async () => {
  failWriteAt = null;
  reloadDataRoot();
  await realFs.rm(tmp, { recursive: true, force: true });
});

describe('applying a data root move', () => {
  it('puts everything back when writing the pointer fails', async () => {
    await seedLauncherData(userData);
    const before = await list(userData);
    const target = path.join(tmp, 'games');
    failWriteAt = dataRootPointerFile();

    await expect(applyDataRoot(target)).rejects.toThrow(
      /Nothing was moved; the data is where it was/,
    );

    expect(await list(userData)).toEqual(before);
    expect(await exists(target)).toBe(false);
    expect(await exists(dataRootPointerFile())).toBe(false);
    expect(dataRoot()).toBe(userData);
  });
});
