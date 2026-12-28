// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ModManifest } from '../src/shared/manifest-schema';
import type { Profile } from '../src/shared/ipc-types';

/**
 * A pack that begins to ship a mod the player had already added from the search.
 */

let root: string;

const profile: Profile = {
  id: 'p1',
  name: 'White Ravens Forge',
  minecraftVersion: '1.21.1',
  modLoader: 'neoforge',
  modLoaderVersion: '21.1.209',
  allocatedRamMb: 4096,
  createdAt: '2026-10-05T00:00:00.000Z',
  updatedAt: '2026-10-05T00:00:00.000Z',
  manifestUrl: 'https://example.test/manifest.json',
};

/** What each address serves; one that is not in here answers with an error. */
const published = new Map<string, string>();

vi.mock('../src/main/window', () => ({ getMainWindow: () => null }));
vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/core/config/settings-manager', () => ({
  getSettings: async () => ({ trustedPublicKeys: [], downloadConcurrency: 1 }),
}));
vi.mock('../src/core/profiles/profile-manager', () => ({ getProfile: async () => profile }));
vi.mock('../src/core/mods/content-manager', () => ({ syncContentFromManifest: async () => {} }));
vi.mock('../src/core/net/download', () => ({
  downloadToFile: async (url: string, dest: string) => {
    const body = published.get(url);
    if (body === undefined) throw new Error(`503 for ${url}`);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, body);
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

const { syncManifest, installResolvedMod, toggleModEnabled } =
  await import('../src/core/mods/mod-sync');
const { readLockFile } = await import('../src/core/mods/lock-file');

const sha256 = (body: string) => crypto.createHash('sha256').update(body).digest('hex');

function pack(contents: Partial<ModManifest>): ModManifest {
  return {
    manifestVersion: 2,
    serverName: 'White Ravens Forge',
    minecraftVersion: '1.21.1',
    modLoader: 'neoforge',
    modLoaderVersion: '21.1.209',
    mods: [],
    resourcePacks: [],
    shaders: [],
    configFiles: [],
    ...contents,
  } as ModManifest;
}

/** One build of Just Enough Items, which Modrinth knows as the project `u6dRKJwZ`. */
const PROJECT = 'u6dRKJwZ';
function build(fileName: string, body: string) {
  const url = `https://cdn.modrinth.com/data/${PROJECT}/versions/${fileName}`;
  published.set(url, body);
  return { url, fileName, sha256: sha256(body) };
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-sync-'));
  await fs.mkdir(path.join(root, 'game', 'mods'), { recursive: true });
  published.clear();
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('a pack that begins to ship a mod the player has', () => {
  it('leaves one build of the mod, and one record of it', async () => {
    // Added from the search, where a mod goes by the id of its project.
    const mine = build('jei-19.21.0.jar', 'the build the player chose');
    await installResolvedMod(
      'p1',
      { id: PROJECT, name: 'Just Enough Items', source: 'modrinth' },
      { ...mine, version: '19.21.0', hashes: { sha256: mine.sha256 } },
    );

    // A pack names its entries as it likes, and says beside the name which project it is.
    const theirs = build('jei-19.22.1.jar', 'the build of the pack');
    await syncManifest(
      'p1',
      pack({
        mods: [
          {
            id: 'jei',
            name: 'Just Enough Items',
            version: '19.22.1',
            source: 'modrinth',
            projectId: PROJECT,
            ...theirs,
            side: 'both',
          },
        ],
      }),
    );

    // Two builds of one mod in the folder, and the loader stops at "duplicate mod".
    expect(await fs.readdir(path.join(root, 'game', 'mods'))).toEqual(['jei-19.22.1.jar']);
    expect((await readLockFile('p1')).map((mod) => mod.fileName)).toEqual(['jei-19.22.1.jar']);
  });

  it('leaves it switched off where the player had switched it off', async () => {
    const mine = build('jei-19.21.0.jar', 'the build the player chose');
    await installResolvedMod(
      'p1',
      { id: PROJECT, name: 'Just Enough Items', source: 'modrinth' },
      { ...mine, version: '19.21.0', hashes: { sha256: mine.sha256 } },
    );
    await toggleModEnabled('p1', PROJECT, false);

    // This one says which project it is by its address alone.
    const theirs = build('jei-19.22.1.jar', 'the build of the pack');
    const entry = {
      id: 'jei',
      name: 'JEI',
      version: '19.22.1',
      source: 'url',
      side: 'both',
    } as const;
    await syncManifest('p1', pack({ mods: [{ ...entry, ...theirs }] }));

    expect(await fs.readdir(path.join(root, 'game', 'mods'))).toEqual(['jei-19.22.1.jar.disabled']);
    expect(await readLockFile('p1')).toMatchObject([{ id: 'jei', enabled: false }]);
  });

  it('leaves one build of it in a sync that stops at something else, too', async () => {
    const mine = build('jei-19.21.0.jar', 'the build the player chose');
    await installResolvedMod(
      'p1',
      { id: PROJECT, name: 'Just Enough Items', source: 'modrinth' },
      { ...mine, version: '19.21.0', hashes: { sha256: mine.sha256 } },
    );
    const of = (id: string, file: { url: string; fileName: string; sha256: string }) =>
      ({ id, name: id, version: '1', source: 'url', side: 'both', ...file }) as const;
    const lost = {
      url: 'https://example.test/lost.jar',
      fileName: 'lost.jar',
      sha256: 'a'.repeat(64),
    };

    await expect(
      syncManifest(
        'p1',
        pack({ mods: [of('jei', build('jei-19.22.1.jar', 'the pack’s')), of('lost', lost)] }),
      ),
    ).rejects.toThrow(/503/);

    // The game is started after a sync that failed, with what is in the folder.
    expect(await fs.readdir(path.join(root, 'game', 'mods'))).toEqual(['jei-19.22.1.jar']);
  });

  it('leaves the other mods the player has added alone', async () => {
    const mine = build('journeymap-6.0.jar', 'another mod altogether');
    await installResolvedMod(
      'p1',
      { id: 'lfHFW1mp', name: 'JourneyMap', source: 'modrinth' },
      { ...mine, version: '6.0', hashes: { sha256: mine.sha256 } },
    );

    const theirs = build('jei-19.22.1.jar', 'the build of the pack');
    await syncManifest(
      'p1',
      pack({
        mods: [
          {
            id: 'jei',
            name: 'Just Enough Items',
            version: '19.22.1',
            source: 'modrinth',
            projectId: PROJECT,
            ...theirs,
            side: 'both',
          },
        ],
      }),
    );

    expect((await fs.readdir(path.join(root, 'game', 'mods'))).sort()).toEqual([
      'jei-19.22.1.jar',
      'journeymap-6.0.jar',
    ]);
  });
});
