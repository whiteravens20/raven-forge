// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import { appendFileSync } from 'node:fs';
import realFs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * A move that has to copy, while the launcher goes on writing its log.
 *
 * The log lies in the folder that is moved, and the move itself writes into it
 * when a folder will not be renamed.
 */

let userData: string;
/** The entry of the data that cannot be renamed, because something has it open. */
let held: string | null = null;
/** The file whose copy comes up short. */
let short: string | null = null;
let logsDir = () => '';

vi.mock('electron', () => ({ app: { getPath: () => userData } }));
// As electron-log does it: every line goes into main.log at once, wherever the
// logs are by then, and one that cannot be written is let go.
vi.mock('../src/main/logger', () => {
  const write = (...line: unknown[]) => {
    try {
      appendFileSync(path.join(logsDir(), 'main.log'), `${line.map(String).join(' ')}\n`);
    } catch {
      /* the folder is on its way */
    }
  };
  return { log: { info: write, warn: write, error: write, debug: write } };
});
vi.mock('../src/core/minecraft/game-launcher', () => ({ isLaunchInProgress: () => false }));
vi.mock('../src/core/util/cancellation', () => ({ hasActiveJobs: () => false }));
vi.mock('../src/core/config/program-location', () => ({ installerFolder: () => null }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const rename = async (from: string, to: string) => {
    if (held !== null && from === path.join(userData, held)) {
      throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    }
    return actual.rename(from, to);
  };
  const copyFile = async (from: string, to: string) => {
    await actual.copyFile(from, to);
    if (short !== null && from.endsWith(short)) await actual.truncate(to, 3);
  };
  const patched = { ...actual, rename, copyFile };
  return { ...patched, default: patched };
});

const { dataRoot, reloadDataRoot } = await import('../src/core/config/data-root');
const { applyDataRoot } = await import('../src/core/config/data-root-move');
const { paths } = await import('../src/core/config/paths');
logsDir = () => paths.logsDir;

let tmp: string;

beforeEach(async () => {
  tmp = await realFs.mkdtemp(path.join(os.tmpdir(), 'rf-move-log-'));
  userData = path.join(tmp, 'userData');
  held = null;
  short = null;
  await realFs.mkdir(path.join(userData, 'logs'), { recursive: true });
  await realFs.writeFile(path.join(userData, 'logs', 'main.log'), 'the launcher started\n');
  await realFs.mkdir(path.join(userData, 'profiles', 'p1'), { recursive: true });
  await realFs.writeFile(path.join(userData, 'profiles', 'p1', 'level.dat'), 'a world');
  await realFs.writeFile(path.join(userData, 'profiles.json'), '[{"id":"p1"}]');
  reloadDataRoot();
});

afterEach(async () => {
  reloadDataRoot();
  await realFs.rm(tmp, { recursive: true, force: true });
});

describe('a move that copies while the log is written', () => {
  it('goes through when the log grows by a line while it runs', async () => {
    held = 'logs';
    const target = path.join(tmp, 'games');

    await expect(applyDataRoot(target)).resolves.toEqual({ target, leftovers: [] });

    reloadDataRoot();
    expect(dataRoot()).toBe(target);
    expect(await realFs.readFile(path.join(target, 'logs', 'main.log'), 'utf-8')).toMatch(
      /^the launcher started\n/,
    );
  });

  it('is still undone when a copy came up short', async () => {
    held = 'profiles';
    short = 'level.dat';

    await expect(applyDataRoot(path.join(tmp, 'games'))).rejects.toThrow(/does not match/);

    reloadDataRoot();
    expect(dataRoot()).toBe(userData);
    expect(await realFs.readFile(path.join(userData, 'profiles', 'p1', 'level.dat'), 'utf-8')).toBe(
      'a world',
    );
  });
});
