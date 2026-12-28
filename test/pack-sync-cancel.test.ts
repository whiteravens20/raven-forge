// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ModManifest } from '../src/shared/manifest-schema';
import type { Profile } from '../src/shared/ipc-types';

/**
 * Cancel, pressed late in a sync.
 *
 * The resource packs and shaders of a pack come last and can be the largest
 * files it has. A launch waits for the sync and starts the game after it, and
 * the only thing that keeps it from doing so is a sync that says it was
 * cancelled.
 */

let root: string;
/** What Cancel was told, once it has been pressed. */
let stopped: boolean | undefined;

const profile: Profile = {
  id: 'p1',
  name: 'White Ravens Classic',
  minecraftVersion: '1.21.4',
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
  getSettings: async () => ({ trustedPublicKeys: [], downloadConcurrency: 1 }),
}));
vi.mock('../src/core/profiles/profile-manager', () => ({ getProfile: async () => profile }));
vi.mock('../src/core/net/download', () => ({
  // The one file there is. The player presses Cancel while it is on its way.
  downloadToFile: async (_url: string, dest: string, options?: { signal?: AbortSignal }) => {
    stopped = cancelJob('p1');
    options?.signal?.throwIfAborted();
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, 'a resource pack');
  },
}));
vi.mock('../src/core/config/paths', () => ({
  paths: {
    profileDir: () => root,
    profileGameDir: () => path.join(root, 'game'),
    profileModsDir: () => path.join(root, 'game', 'mods'),
    profileResourcePacksDir: () => path.join(root, 'game', 'resourcepacks'),
    profileShadersDir: () => path.join(root, 'game', 'shaderpacks'),
    profileLockFile: () => path.join(root, 'mods.lock.json'),
    profileSyncStateFile: () => path.join(root, 'sync-state.json'),
    profileManifestCacheFile: () => path.join(root, 'manifest.cache.json'),
  },
}));

const { cancelJob, isCancellation } = await import('../src/core/util/cancellation');
const { syncManifest } = await import('../src/core/mods/mod-sync');

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-late-cancel-'));
  await fs.mkdir(path.join(root, 'game'), { recursive: true });
  stopped = undefined;
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('a sync that is cancelled late', () => {
  it('ends as cancelled when Cancel is pressed while a resource pack comes down', async () => {
    const pack = {
      manifestVersion: 2,
      serverName: 'White Ravens Classic',
      minecraftVersion: '1.21.4',
      modLoader: 'fabric',
      modLoaderVersion: '0.19.3',
      mods: [],
      resourcePacks: [
        {
          id: 'ravens-look',
          name: 'Ravens Look',
          source: 'url',
          url: 'https://example.test/ravens-look.zip',
        },
      ],
      shaders: [],
      configFiles: [],
    } as ModManifest;

    // Asked the way a launch asks before it goes on to start the game.
    await expect(syncManifest('p1', pack)).rejects.toSatisfy(isCancellation);
    expect(stopped).toBe(true);
    // At once, and not when a file of some hundred megabytes had come down after all.
    expect(await fs.readdir(path.join(root, 'game', 'resourcepacks'))).toEqual([]);
  });
});
