// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ModManifest } from '../src/shared/manifest-schema';
import type { Profile } from '../src/shared/ipc-types';

/**
 * A pack of which one file cannot be fetched for a while, and the settings of the player meanwhile.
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

const { syncManifest } = await import('../src/core/mods/mod-sync');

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

/** One config file of the pack; served, unless its host is having a bad day. */
function config(file: string, body: string, served = true) {
  const url = `https://example.test/overrides/${file}`;
  if (served) published.set(url, body);
  return { path: file, url, sha256: sha256(body) };
}

const gameFile = (name: string) => path.join(root, 'game', name);

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-sync-'));
  await fs.mkdir(path.join(root, 'game', 'mods'), { recursive: true });
  published.clear();
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('a config file that arrived in a sync that did not finish', () => {
  it('is not put over what the player has made of it since', async () => {
    const halfThere = pack({
      configFiles: [
        config('options.txt', 'fov:80\n'),
        config('voicechat.properties', 'port=24454\n', false),
      ],
    });
    await expect(syncManifest('p1', halfThere)).rejects.toThrow(/503/);
    expect(await fs.readFile(gameFile('options.txt'), 'utf-8')).toBe('fov:80\n');

    // The game starts all the same after a sync that failed, and rewrites this
    // file when it is closed.
    await fs.writeFile(gameFile('options.txt'), 'fov:110\nkey_key.jump:key.keyboard.space\n');

    // The next launch syncs again, and the other file is still not to be had.
    await expect(syncManifest('p1', halfThere)).rejects.toThrow(/503/);
    expect(await fs.readFile(gameFile('options.txt'), 'utf-8')).toBe(
      'fov:110\nkey_key.jump:key.keyboard.space\n',
    );
  });

  it('does not keep the file that was missing from being delivered later', async () => {
    const configs = [
      config('options.txt', 'fov:80\n'),
      config('voicechat.properties', 'port=24454\n', false),
    ];
    await expect(syncManifest('p1', pack({ configFiles: configs }))).rejects.toThrow(/503/);

    config('voicechat.properties', 'port=24454\n');
    await syncManifest('p1', pack({ configFiles: configs }));

    expect(await fs.readFile(gameFile('voicechat.properties'), 'utf-8')).toBe('port=24454\n');
  });
});
