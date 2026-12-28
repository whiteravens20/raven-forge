// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * Data that a move left in the other folder, and a start that cannot fetch it.
 *
 * The same thing that stopped the move, an antivirus or a window open on the
 * folder, can still be there at the next start. The marker is all that says
 * where the data is, so it has to outlast that start.
 */

let userData: string;

vi.mock('electron', () => ({ app: { getPath: () => userData } }));
vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/core/minecraft/game-launcher', () => ({ isLaunchInProgress: () => false }));
vi.mock('../src/core/config/program-location', () => ({ installerFolder: () => null }));

const { reloadDataRoot } = await import('../src/core/config/data-root');
const { recoverInterruptedMove } = await import('../src/core/config/data-root-move');
const { ensureDataDirectories } = await import('../src/main/init');

let tmp: string;
const world = path.join('profiles', 'p1', '.minecraft', 'saves', 'World', 'level.dat');

/** What the launcher does at every start: fetch what a move left, then make its folders. */
async function start(): Promise<void> {
  recoverInterruptedMove(userData);
  await ensureDataDirectories();
}

beforeEach(async () => {
  tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-stranded-'));
  userData = path.join(tmp, 'userData');
  reloadDataRoot();
});

afterEach(async () => {
  vi.restoreAllMocks();
  reloadDataRoot();
  await fs.rm(tmp, { recursive: true, force: true });
});

describe('what a move left in the other folder', () => {
  it('is brought back at a later start when the first could not', async () => {
    // Cut off after the profiles were renamed across.
    const other = path.join(tmp, 'games');
    await fs.mkdir(path.dirname(path.join(other, world)), { recursive: true });
    await fs.writeFile(path.join(other, world), 'a world');
    await fs.writeFile(path.join(other, '.raven-forge-moving'), `from ${userData}\n`);
    await fs.mkdir(userData);
    await fs.writeFile(path.join(userData, 'profiles.json'), '[{"id":"p1"}]');
    await fs.writeFile(path.join(userData, '.raven-forge-moving'), `to ${other}\n`);

    // Something has a file in there open at the first start, and not at the second.
    const held = vi.spyOn(fsSync, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('EBUSY: resource busy or locked, rename'), { code: 'EBUSY' });
    });
    await start();
    held.mockRestore();
    await start();

    await expect(fs.readFile(path.join(userData, world), 'utf-8')).resolves.toBe('a world');
  });
});
