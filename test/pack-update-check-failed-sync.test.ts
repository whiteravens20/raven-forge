// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ModManifest } from '../src/shared/manifest-schema';
import type { InstalledMod, Profile } from '../src/shared/ipc-types';

/**
 * The check at start, on a profile whose last sync failed.
 *
 * It counts mods, and a sync also stops at a resource pack, a config file or a
 * jar that cannot be fetched again. So a pack that has not moved says nothing
 * about whether the failure is over.
 */

let root: string;

const profile: Profile = {
  id: 'p1',
  name: 'White Ravens Classic',
  minecraftVersion: '26.2',
  modLoader: 'fabric',
  modLoaderVersion: '0.19.3',
  allocatedRamMb: 4096,
  createdAt: '2026-08-09T00:00:00.000Z',
  updatedAt: '2026-08-09T00:00:00.000Z',
  manifestUrl: 'https://example.test/manifest.json',
};

vi.mock('../src/main/window', () => ({ getMainWindow: () => null }));
vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/core/config/settings-manager', () => ({
  getSettings: async () => ({ trustedPublicKeys: [] }),
}));
vi.mock('../src/core/profiles/profile-manager', () => ({
  getProfile: async () => profile,
  getAllProfiles: async () => [profile],
}));
vi.mock('../src/core/mods/content-manager', () => ({ syncContentFromManifest: async () => {} }));
vi.mock('../src/core/config/paths', () => ({
  paths: {
    profileGameDir: () => path.join(root, 'game'),
    profileModsDir: () => path.join(root, 'game', 'mods'),
    profileLockFile: () => path.join(root, 'installed.lock'),
    profileSyncStateFile: () => path.join(root, 'sync-state.json'),
    profileManifestCacheFile: () => path.join(root, 'manifest.cache.json'),
  },
}));

const { checkForPackUpdates, getProfileSyncStatus } = await import('../src/core/mods/mod-sync');

/** The pack: one mod, and a resource pack nobody can fetch any more. */
const pack: ModManifest = {
  manifestVersion: 2,
  serverName: 'White Ravens Classic',
  minecraftVersion: '26.2',
  modLoader: 'fabric',
  modLoaderVersion: '0.19.3',
  mods: [
    {
      id: 'jei',
      name: 'JEI',
      version: '30.17',
      source: 'url',
      url: 'https://example.test/jei.jar',
      fileName: 'jei-30.17.jar',
      side: 'client',
    },
  ],
  resourcePacks: [
    { id: 'faithful', name: 'Faithful', source: 'url', url: 'https://example.test/faithful.zip' },
  ],
  shaders: [],
  configFiles: [],
};

const installed: InstalledMod[] = [
  {
    id: 'jei',
    name: 'JEI',
    version: '30.17',
    source: 'url',
    fileName: 'jei-30.17.jar',
    enabled: true,
    fromManifest: true,
  },
];

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-pack-check-failed-'));
  await fs.writeFile(path.join(root, 'installed.lock'), JSON.stringify(installed));
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json(pack, { headers: { etag: '"v1"' } })),
  );
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await fs.rm(root, { recursive: true, force: true });
});

describe('a pack that moved in nothing but a resource pack', () => {
  it('is something the profile is behind on', async () => {
    const state = { lastSyncedAt: '2026-08-04T07:39:36.785Z', pendingUpdates: 0, status: 'synced' };
    await fs.writeFile(path.join(root, 'sync-state.json'), JSON.stringify(state));
    const lastSynced = {
      ...pack,
      resourcePacks: [{ ...pack.resourcePacks[0], url: 'https://example.test/faithful-old.zip' }],
    };
    await fs.writeFile(path.join(root, 'manifest.cache.json'), JSON.stringify(lastSynced));

    await checkForPackUpdates('p1');

    expect(await getProfileSyncStatus('p1')).toMatchObject({
      status: 'updates-available',
      pendingUpdates: 1,
    });
  });
});

describe('a profile whose last sync failed', () => {
  it('is still failed after a check that finds the same pack', async () => {
    const failure = 'Download failed (404): example.test';
    await fs.writeFile(
      path.join(root, 'sync-state.json'),
      JSON.stringify({
        lastSyncedAt: '2026-08-04T07:39:36.785Z',
        manifestEtag: '"v0"',
        pendingUpdates: 0,
        status: 'error',
        errorMessage: failure,
        noConnection: false,
      }),
    );

    await checkForPackUpdates('p1');

    expect(await getProfileSyncStatus('p1')).toMatchObject({
      status: 'error',
      errorMessage: failure,
    });
  });
});
