// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { withDistinctEntries } from '../src/core/mods/manifest-entries';
import type { MrpackContents } from '../src/core/packs/mrpack';
import type { ModManifest } from '../src/shared/manifest-schema';
import type { Profile } from '../src/shared/ipc-types';

/**
 * A pack that holds two files of one Modrinth project, as packs do: HORIZONS
 * carries two builds of Puzzles Lib. Installed by the real sync, onto a disk.
 */

let root: string;

const profile: Profile = {
  id: 'p1',
  name: 'HORIZONS',
  minecraftVersion: '1.20.1',
  modLoader: 'fabric',
  modLoaderVersion: '0.16.9',
  allocatedRamMb: 4096,
  createdAt: '2026-10-05T00:00:00.000Z',
  updatedAt: '2026-10-05T00:00:00.000Z',
};

/** What each address serves. */
const published = new Map<string, string>();

vi.mock('../src/main/window', () => ({ getMainWindow: () => null }));
vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/core/config/settings-manager', () => ({
  getSettings: async () => ({ trustedPublicKeys: [], downloadConcurrency: 1 }),
}));
vi.mock('../src/core/profiles/profile-manager', () => ({
  getProfile: async () => profile,
  createProfile: async () => profile,
  deleteProfile: async () => {},
}));
vi.mock('../src/core/mods/content-manager', () => ({ syncContentFromManifest: async () => {} }));
vi.mock('../src/core/net/download', () => ({
  downloadToFile: async (url: string, dest: string) => {
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, published.get(url)!);
  },
}));
vi.mock('../src/core/config/paths', () => ({
  paths: {
    profileGameDir: () => path.join(root, 'game'),
    profileModsDir: () => path.join(root, 'game', 'mods'),
    profileLockFile: () => path.join(root, 'installed.lock'),
    profileSyncStateFile: () => path.join(root, 'sync-state.json'),
    profileManifestCacheFile: () => path.join(root, 'manifest.cache.json'),
  },
}));

const { mrpackToManifest } = await import('../src/core/packs/pack-installer');
const { syncManifest, getInstalledMods, toggleModEnabled } =
  await import('../src/core/mods/mod-sync');

const NEWER = 'PuzzlesLib-v8.1.20-1.20.1-Fabric.jar';
const OLDER = 'PuzzlesLib-v8.0.15-1.20.1-Fabric.jar';

/** One file of the project, as the index of a pack names it. */
function puzzlesLib(fileName: string, version: string) {
  const url = `https://cdn.modrinth.com/data/QAGBst4M/versions/${version}/${fileName}`;
  const body = `bytes of ${fileName}`;
  published.set(url, body);
  const sha512 = crypto.createHash('sha512').update(body).digest('hex');
  return { path: `mods/${fileName}`, hashes: { sha512 }, downloads: [url] };
}

const horizons = (): MrpackContents => ({
  name: 'HORIZONS',
  version: '1.5',
  minecraftVersion: '1.20.1',
  modLoader: 'fabric',
  modLoaderVersion: '0.16.9',
  files: [puzzlesLib(NEWER, 'nEwEr001'), puzzlesLib(OLDER, 'oLdEr001')],
  overrides: [],
});

const jars = async () => (await fs.readdir(path.join(root, 'game', 'mods'))).sort();

/** Install the pack, and switch the older build off as the mods page does: by its id. */
async function installAndSwitchOff(): Promise<void> {
  await syncManifest('p1', mrpackToManifest(horizons()));
  const older = (await getInstalledMods('p1')).find((mod) => mod.fileName === OLDER);
  await toggleModEnabled('p1', older!.id, false);
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-one-project-'));
  await fs.mkdir(path.join(root, 'game', 'mods'), { recursive: true });
  published.clear();
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('one of two files a pack has of a project', () => {
  it('can be switched off without the other', async () => {
    await installAndSwitchOff();

    expect(await jars()).toEqual([`${OLDER}.disabled`, NEWER]);
  });

  it('stays switched off through the next sync, with both files there', async () => {
    await installAndSwitchOff();

    await syncManifest('p1', mrpackToManifest(horizons()));

    expect(await jars()).toEqual([`${OLDER}.disabled`, NEWER]);
  });
});

describe('a profile made before the two files had ids of their own', () => {
  it('has both told apart by its next sync', async () => {
    // Imported by an earlier build: both under the project, in the copy and on the list.
    const manifest = mrpackToManifest(horizons());
    const alike = manifest.mods.map(({ projectId: _projectId, ...mod }) => ({
      ...mod,
      id: manifest.mods[0].id,
    }));
    await syncManifest('p1', { ...manifest, mods: [alike[0]] });
    await fs.writeFile(
      path.join(root, 'manifest.cache.json'),
      JSON.stringify({ ...manifest, mods: alike }),
    );

    await syncManifest('p1');

    const mods = await getInstalledMods('p1');
    expect(new Set(mods.map((mod) => mod.id)).size).toBe(2);
    expect(await jars()).toEqual([OLDER, NEWER]);
  });
});

describe('entries that only their version tells apart', () => {
  it('all stay, each under an id of its own', () => {
    const mods = ['1.0', '1.1', '1.2'].map((version) => ({ id: 'lib', name: 'Lib', version }));
    const manifest = { mods, resourcePacks: [], shaders: [], configFiles: [] };

    const told = withDistinctEntries(manifest as unknown as ModManifest).mods;

    expect(told.map((mod) => mod.version)).toEqual(['1.0', '1.1', '1.2']);
    expect(new Set(told.map((mod) => mod.id)).size).toBe(3);
  });
});
