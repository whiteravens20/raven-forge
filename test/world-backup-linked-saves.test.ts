// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * A backup of worlds that are kept somewhere else.
 *
 * Worlds grow large, and a player who moves them to another drive, or lets two
 * profiles share them, leaves a link where `saves/` was. The game follows it
 * and so does the list of worlds. A backup has to as well: a copy of the link
 * is a second name for the very worlds it was meant to keep safe.
 */

let root: string;
let gameDir: string;

vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/core/config/paths', () => ({
  paths: {
    profileBackupsDir: () => path.join(root, 'backups'),
    profileGameDir: () => gameDir,
  },
}));
vi.mock('../src/core/profiles/profile-manager', () => ({
  getProfile: async () => ({ id: 'p1', name: 'Survival' }),
  directorySize: async () => 1,
}));

const { backupWorlds, listBackups, restoreBackup } =
  await import('../src/core/profiles/world-backup');

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-linked-worlds-'));
  gameDir = path.join(root, '.minecraft');
  await fs.mkdir(gameDir, { recursive: true });
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

const elsewhere = () => path.join(root, 'other-drive', 'worlds');
const level = () => path.join(gameDir, 'saves', 'Home', 'level.dat');

/** A profile whose worlds lie on another drive, with one of them in it. */
async function keepWorldsElsewhere(): Promise<void> {
  await fs.mkdir(path.join(elsewhere(), 'Home'), { recursive: true });
  // A junction is the link Windows lets anybody make; elsewhere it is a link
  // like any other.
  await fs.symlink(elsewhere(), path.join(gameDir, 'saves'), 'junction');
  await fs.writeFile(level(), 'as the old version left it');
}

describe('a backup of worlds kept elsewhere', () => {
  it('puts the worlds back as they were when saves is a link to a folder elsewhere', async () => {
    await keepWorldsElsewhere();

    const backup = await backupWorlds('p1', 'version-change');
    await fs.writeFile(level(), 'as the new version made it');
    await restoreBackup('p1', backup.id);

    expect(await fs.readFile(level(), 'utf-8')).toBe('as the old version left it');
    // Into the same folder, which can be a drive of its own, and the link is one still.
    expect(await fs.readFile(path.join(elsewhere(), 'Home', 'level.dat'), 'utf-8')).toBe(
      'as the old version left it',
    );
    expect((await fs.lstat(path.join(gameDir, 'saves'))).isSymbolicLink()).toBe(true);
  });

  it('leaves alone what belongs to the drive when saves leads to a whole one', async () => {
    await keepWorldsElsewhere();
    const drive = path.join(elsewhere(), 'lost+found');
    await fs.mkdir(drive);
    // Nobody but the system reads it. On Windows the mode says nothing, and there the
    // folder has another name.
    await fs.chmod(drive, 0o000);
    await fs.mkdir(path.join(elsewhere(), 'System Volume Information'));

    try {
      const backup = await backupWorlds('p1', 'version-change');
      expect(backup.worlds).toEqual(['Home']);
      expect(await fs.readdir(path.join(root, 'backups', backup.id, 'saves'))).toEqual(['Home']);

      await fs.writeFile(level(), 'as the new version made it');
      await restoreBackup('p1', backup.id);

      expect(await fs.readFile(level(), 'utf-8')).toBe('as the old version left it');
      expect((await fs.readdir(elsewhere())).sort()).toEqual([
        'Home',
        'System Volume Information',
        'lost+found',
      ]);
    } finally {
      await fs.chmod(drive, 0o700);
    }
  });

  it('takes a world for one whatever it is called', async () => {
    await keepWorldsElsewhere();
    await fs.mkdir(path.join(elsewhere(), 'lost+found'));
    await fs.writeFile(path.join(elsewhere(), 'lost+found', 'level.dat'), 'a world');

    expect((await backupWorlds('p1', 'manual')).worlds.sort()).toEqual(['Home', 'lost+found']);
  });

  it('is not offered where an earlier build left a link in the place of a copy', async () => {
    await keepWorldsElsewhere();
    const id = '2026-10-01T10-00-00-000';
    const dir = path.join(root, 'backups', id);
    await fs.mkdir(dir, { recursive: true });
    await fs.symlink(elsewhere(), path.join(dir, 'saves'), 'junction');
    const record = { createdAt: '2026-10-01T10:00:00.000Z', reason: 'manual', worlds: ['Home'] };
    await fs.writeFile(path.join(dir, 'backup.json'), JSON.stringify(record));

    expect(await listBackups('p1')).toEqual([]);
    await expect(restoreBackup('p1', id)).rejects.toThrow(/holds no worlds/);
    expect(await fs.readFile(level(), 'utf-8')).toBe('as the old version left it');
  });
});
