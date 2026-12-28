// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ModSearchResult } from '../src/shared/ipc-types';
import type { ModrinthVersion } from '../src/core/mods/modrinth-api';

vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/main/window', () => ({ getMainWindow: () => null }));

const getProfile = vi.fn<(profileId: string) => Promise<unknown>>();
vi.mock('../src/core/profiles/profile-manager', async (original) => ({
  ...(await original<typeof import('../src/core/profiles/profile-manager')>()),
  getProfile: (profileId: string) => getProfile(profileId),
}));

const getVersion = vi.fn<(versionId: string) => Promise<ModrinthVersion>>();
const getModVersions =
  vi.fn<
    (projectId: string, gameVersion?: string, loaders?: string[]) => Promise<ModrinthVersion[]>
  >();
vi.mock('../src/core/mods/modrinth-api', async (original) => ({
  ...(await original<typeof import('../src/core/mods/modrinth-api')>()),
  getVersion: (versionId: string) => getVersion(versionId),
  getModVersions: (projectId: string, gameVersion?: string, loaders?: string[]) =>
    getModVersions(projectId, gameVersion, loaders),
}));

const downloadToFile = vi.fn<(...args: unknown[]) => Promise<void>>();
vi.mock('../src/core/net/download', () => ({
  downloadToFile: (...args: unknown[]) => downloadToFile(...args),
}));

const readLockFile = vi.fn<(profileId: string) => Promise<unknown[]>>();
const mutateLockFile = vi.fn<(...args: unknown[]) => Promise<void>>();
vi.mock('../src/core/mods/lock-file', async (original) => ({
  ...(await original<typeof import('../src/core/mods/lock-file')>()),
  readLockFile: (profileId: string) => readLockFile(profileId),
  mutateLockFile: (...args: unknown[]) => mutateLockFile(...args),
}));

const resolveDependencies =
  vi.fn<(...args: unknown[]) => Promise<{ resolved: unknown[]; unresolved: string[] }>>();
vi.mock('../src/core/mods/compatibility', () => ({
  resolveDependencies: (...args: unknown[]) => resolveDependencies(...args),
}));

let tempModsDir = '';
vi.mock('../src/core/config/paths', async (original) => {
  const actual = await original<typeof import('../src/core/config/paths')>();
  return {
    ...actual,
    paths: {
      ...actual.paths,
      profileModsDir: () => tempModsDir,
    },
  };
});

const { installModFromSearch } = await import('../src/core/mods/mod-sync');

const mod: ModSearchResult = {
  id: 'AANobbMI',
  slug: 'sodium',
  name: 'Sodium',
  description: 'Rendering engine optimization mod',
  author: 'jellysquid3',
  downloads: 1000,
  versions: ['1.21.4'],
  categories: ['optimization'],
};

const build = (id: string, versionNumber: string): ModrinthVersion => ({
  id,
  project_id: 'AANobbMI',
  name: `Sodium ${versionNumber}`,
  version_number: versionNumber,
  game_versions: ['1.21.4'],
  loaders: ['fabric'],
  files: [
    {
      hashes: { sha1: 'd'.repeat(40), sha512: 'c'.repeat(128) },
      url: `https://cdn.modrinth.com/data/AANobbMI/versions/${id}/sodium-${versionNumber}.jar`,
      filename: `sodium-${versionNumber}.jar`,
      primary: true,
      size: 1024,
    },
  ],
  dependencies: [],
});

beforeEach(async () => {
  vi.clearAllMocks();
  tempModsDir = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-resolve-install-'));
  readLockFile.mockResolvedValue([]);
  mutateLockFile.mockResolvedValue(undefined);
  downloadToFile.mockResolvedValue(undefined);
  resolveDependencies.mockResolvedValue({ resolved: [], unresolved: [] });
});

afterEach(async () => {
  await fs.rm(tempModsDir, { recursive: true, force: true });
});

describe('resolveInstallVersion (via installModFromSearch)', () => {
  it('fetches the specified build by id when versionId is given, without consulting the profile', async () => {
    getVersion.mockResolvedValue(build('ver-explicit', '0.6.5'));

    await installModFromSearch('prof-1', mod, 'ver-explicit');

    expect(getVersion).toHaveBeenCalledWith('ver-explicit');
    expect(getModVersions).not.toHaveBeenCalled();
    expect(downloadToFile).toHaveBeenCalledWith(
      'https://cdn.modrinth.com/data/AANobbMI/versions/ver-explicit/sodium-0.6.5.jar',
      path.join(tempModsDir, 'sodium-0.6.5.jar'),
      {
        secure: true,
        verify: { hashes: { sha512: 'c'.repeat(128) }, label: 'Sodium' },
      },
    );
    // The profile is asked for once, and only after the build: by what looks up the dependencies.
    expect(getProfile).toHaveBeenCalledTimes(1);
    expect(getProfile.mock.invocationCallOrder[0]).toBeGreaterThan(
      getVersion.mock.invocationCallOrder[0],
    );
  });

  it('resolves the newest build for the profile game version and accepted loaders when versionId is omitted', async () => {
    getProfile.mockResolvedValue({
      id: 'prof-quilt',
      minecraftVersion: '1.21.4',
      modLoader: 'quilt',
    });
    getModVersions.mockResolvedValue([build('newest', '0.6.9'), build('older', '0.6.5')]);

    await installModFromSearch('prof-quilt', mod);

    expect(getVersion).not.toHaveBeenCalled();
    expect(getProfile).toHaveBeenCalledWith('prof-quilt');
    expect(getModVersions).toHaveBeenCalledWith('AANobbMI', '1.21.4', ['quilt', 'fabric']);
    expect(downloadToFile).toHaveBeenCalledWith(
      'https://cdn.modrinth.com/data/AANobbMI/versions/newest/sodium-0.6.9.jar',
      path.join(tempModsDir, 'sodium-0.6.9.jar'),
      {
        secure: true,
        verify: { hashes: { sha512: 'c'.repeat(128) }, label: 'Sodium' },
      },
    );
  });

  it('queries with no game version or loaders when the profile does not exist', async () => {
    getProfile.mockResolvedValue(null);
    getModVersions.mockResolvedValue([build('any-build', '0.6.5')]);

    await installModFromSearch('missing-prof', mod);

    expect(getProfile).toHaveBeenCalledWith('missing-prof');
    expect(getModVersions).toHaveBeenCalledWith('AANobbMI', undefined, []);
    expect(downloadToFile).toHaveBeenCalledWith(
      'https://cdn.modrinth.com/data/AANobbMI/versions/any-build/sodium-0.6.5.jar',
      path.join(tempModsDir, 'sodium-0.6.5.jar'),
      {
        secure: true,
        verify: { hashes: { sha512: 'c'.repeat(128) }, label: 'Sodium' },
      },
    );
  });

  it('throws with the game version and joined loader names when no build matches a profile', async () => {
    getProfile.mockResolvedValue({
      id: 'prof-quilt',
      minecraftVersion: '1.21.4',
      modLoader: 'quilt',
    });
    getModVersions.mockResolvedValue([]);

    await expect(installModFromSearch('prof-quilt', mod)).rejects.toThrow(
      /^No Modrinth release for Sodium on MC 1\.21\.4 \/ quilt or fabric$/,
    );
    expect(downloadToFile).not.toHaveBeenCalled();
  });

  it('throws with "any" and "any loader" when the profile does not exist and no build is returned', async () => {
    getProfile.mockResolvedValue(null);
    getModVersions.mockResolvedValue([]);

    await expect(installModFromSearch('missing-prof', mod)).rejects.toThrow(
      /^No Modrinth release for Sodium on MC any \/ any loader$/,
    );
    expect(downloadToFile).not.toHaveBeenCalled();
  });

  it('throws with the game version and "any loader" when a vanilla profile has no matching build', async () => {
    getProfile.mockResolvedValue({
      id: 'prof-vanilla',
      minecraftVersion: '1.21.4',
      modLoader: 'vanilla',
    });
    getModVersions.mockResolvedValue([]);

    await expect(installModFromSearch('prof-vanilla', mod)).rejects.toThrow(
      /^No Modrinth release for Sodium on MC 1\.21\.4 \/ any loader$/,
    );
    expect(downloadToFile).not.toHaveBeenCalled();
  });
});
