// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { InstalledMod, Profile } from '../src/shared/ipc-types';

/**
 * Exporting a profile again, over the pack of the last time.
 */

let root: string;
let gameDir: string;

const profile: Profile = {
  id: 'p1',
  name: 'Hand-built',
  minecraftVersion: '1.21.4',
  modLoader: 'fabric',
  modLoaderVersion: '0.16.9',
  allocatedRamMb: 4096,
  createdAt: '2026-08-18T00:00:00.000Z',
  updatedAt: '2026-08-18T00:00:00.000Z',
};

vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/core/profiles/profile-manager', () => ({ getProfile: async () => profile }));
vi.mock('../src/core/config/paths', () => ({
  paths: {
    profileGameDir: () => gameDir,
    profileModsDir: () => path.join(gameDir, 'mods'),
    profileShadersDir: () => path.join(gameDir, 'shaderpacks'),
    profileResourcePacksDir: () => path.join(gameDir, 'resourcepacks'),
    profileLockFile: () => path.join(root, 'installed.lock'),
  },
}));
vi.mock('../src/core/mods/content-manager', () => ({ listContent: async () => [] }));
vi.mock('../src/core/modloader/loader-manager', () => ({
  resolveDefaultLoaderVersion: async () => '0.16.9',
}));
vi.mock('../src/core/mods/modrinth-api', () => ({
  versionsByHash: async () => new Map(),
  primaryFile: (version: { files: unknown[] }) => version.files[0],
}));

const { exportProfileAsMrpack } = await import('../src/core/packs/mrpack-export');
const { readMrpack } = await import('../src/core/packs/mrpack');

const mod = (id: string, fileName: string): InstalledMod => ({
  id,
  name: id,
  version: '1.0.0',
  source: 'local',
  fileName,
  enabled: true,
  fromManifest: false,
});
const lock = (mods: InstalledMod[]) =>
  fs.writeFile(path.join(root, 'installed.lock'), JSON.stringify(mods));

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'mrpack-again-'));
  gameDir = path.join(root, '.minecraft');
  await fs.mkdir(path.join(gameDir, 'mods'), { recursive: true });
  await fs.writeFile(path.join(gameDir, 'mods', 'private.jar'), 'a private build');
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('exporting over an earlier pack', () => {
  it('leaves the pack that was there when a newer export of it fails', async () => {
    const dest = path.join(root, 'Hand-built.mrpack');
    await lock([mod('private', 'private.jar')]);
    await exportProfileAsMrpack('p1', dest);
    const before = await fs.readFile(dest);

    // Two entries for one file cannot both go into the archive, so packing stops
    // when it is under way.
    await lock([mod('private', 'private.jar'), mod('the-same-again', 'private.jar')]);
    await expect(exportProfileAsMrpack('p1', dest)).rejects.toThrow(/Duplicate entry/);

    expect((await fs.readdir(root)).filter((name) => name.includes('mrpack'))).toEqual([
      'Hand-built.mrpack',
    ]);
    expect((await fs.readFile(dest)).equals(before)).toBe(true);
    expect((await readMrpack(dest)).overrides.map((o) => o.path)).toEqual(['mods/private.jar']);
  });

  it('puts the newer pack in the place of the earlier one when it is whole', async () => {
    const dest = path.join(root, 'Hand-built.mrpack');
    await lock([mod('private', 'private.jar')]);
    await exportProfileAsMrpack('p1', dest);

    await fs.writeFile(path.join(gameDir, 'mods', 'another.jar'), 'another build');
    await lock([mod('private', 'private.jar'), mod('another', 'another.jar')]);
    await exportProfileAsMrpack('p1', dest);

    expect((await readMrpack(dest)).overrides.map((o) => o.path).sort()).toEqual([
      'mods/another.jar',
      'mods/private.jar',
    ]);
  });
});
