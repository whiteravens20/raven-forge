// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { PackImport, Profile } from '../src/shared/ipc-types';

/**
 * A manifest at an address the player pasted. Each file is judged by where it is
 * fetched from and by where it ends up.
 */

vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));

/** The hashes Modrinth knows. */
const known = vi.hoisted(() => new Set<string>());
vi.mock('../src/core/mods/modrinth-api', () => ({
  versionsByHash: async (hashes: string[]) =>
    new Map(hashes.filter((hash) => known.has(hash)).map((hash) => [hash, {}])),
  getModVersions: async () => [],
  primaryFile: (version: { files: unknown[] }) => version.files[0],
}));
vi.mock('../src/core/config/settings-manager', () => ({
  getSettings: async () => ({ trustedPublicKeys: [] }),
}));
const createProfile = vi.fn(async (data: Partial<Profile>) => ({ ...data, id: 'new' }) as Profile);
vi.mock('../src/core/profiles/profile-manager', () => ({
  createProfile: (data: Partial<Profile>) => createProfile(data),
  deleteProfile: async () => {},
}));
vi.mock('../src/core/mods/mod-sync', () => ({ syncManifest: async () => {} }));
vi.mock('../src/core/mods/lock-file', () => ({ mutateLockFile: async () => {} }));
vi.mock('../src/core/net/download', () => ({
  downloadToFile: async (_url: string, dest: string) => {
    await fs.writeFile(dest, JSON.stringify(manifest));
  },
}));

const HASH = 'f'.repeat(128);
const configFiles: Array<{ path: string; url: string; sha512: string }> = [];
const manifest = {
  configFiles,
  manifestVersion: 2,
  serverName: 'A Server',
  minecraftVersion: '1.21.4',
  modLoader: 'fabric',
  mods: [
    {
      id: 'sodium',
      name: 'Sodium',
      version: '0.6.5',
      source: 'modrinth',
      projectId: 'AANobbMI',
      url: 'https://files.example.com/sodium.jar',
      fileName: 'sodium.jar',
      sha512: HASH,
    },
  ],
};

let root: string;
let installer: typeof import('../src/core/packs/pack-installer');
const paste = (): Promise<PackImport> =>
  installer.createProfileFromUrl('https://example.com/manifest.json');

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-named-modrinth-'));
  process.env.RAVENFORGE_DATA_DIR = root;
  await fs.mkdir(path.join(root, 'cache'), { recursive: true });
  known.clear();
  configFiles.length = 0;
  createProfile.mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(manifest))),
  );
  vi.resetModules();
  const { reloadDataRoot } = await import('../src/core/config/data-root');
  reloadDataRoot();
  installer = await import('../src/core/packs/pack-installer');
});

afterEach(async () => {
  vi.unstubAllGlobals();
  delete process.env.RAVENFORGE_DATA_DIR;
  await fs.rm(root, { recursive: true, force: true });
});

describe('a manifest from a stranger', () => {
  it('judges a mod by its address, whatever source it names', async () => {
    const result = await paste();

    expect(createProfile).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      review: { unknown: [{ path: 'mods/sodium.jar', from: 'files.example.com', key: HASH }] },
    });
  });

  it('judges a file by the folder it ends up in, however the path is written', async () => {
    known.add(HASH);
    configFiles.push({
      path: 'config/../mods/library.zip',
      url: 'https://files.example.com/library.zip',
      sha512: 'e'.repeat(128),
    });

    expect(await paste()).toMatchObject({
      review: { unknown: [{ from: 'files.example.com', key: 'e'.repeat(128) }] },
    });
  });

  it('does not ask about one that Modrinth has published, wherever it is fetched from', async () => {
    known.add(HASH);

    expect(await paste()).toHaveProperty('profile');
  });
});
