// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ModManifest } from '../src/shared/manifest-schema';
import type { Profile } from '../src/shared/ipc-types';

/**
 * A mod that goes to its next build in a sync that could not take the old one away.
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

/** One build of a mod, served under the name it has in the folder. */
function moonlight(version: string) {
  const fileName = `moonlight-${version}.jar`;
  const url = `https://example.test/mods/${fileName}`;
  const body = `build ${version}`;
  published.set(url, body);
  return {
    id: 'moonlight',
    name: 'Moonlight Lib',
    version,
    source: 'url' as const,
    url,
    fileName,
    sha256: sha256(body),
    side: 'both' as const,
  };
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-sync-'));
  await fs.mkdir(path.join(root, 'game', 'mods'), { recursive: true });
  published.clear();
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('a build whose predecessor could not be deleted', () => {
  it('is alone in the folder once a later sync has gone through', async () => {
    const jars = async () => (await fs.readdir(path.join(root, 'game', 'mods'))).sort();
    await syncManifest('p1', pack({ mods: [moonlight('1')] }));

    // A directory where the jar should be: `rm` without `recursive` refuses it,
    // which stands in here for a file the running game holds open on Windows.
    const old = path.join(root, 'game', 'mods', 'moonlight-1.jar');
    await fs.rm(old);
    await fs.mkdir(old);
    await expect(syncManifest('p1', pack({ mods: [moonlight('2')] }))).rejects.toThrow();

    // The game is closed: the old jar is a file like any other again.
    await fs.rmdir(old);
    await fs.writeFile(old, 'build 1');
    await syncManifest('p1', pack({ mods: [moonlight('2')] }));

    expect((await readLockFile('p1')).map((mod) => mod.fileName)).toEqual(['moonlight-2.jar']);
    expect(await jars()).toEqual(['moonlight-2.jar']);
  });
});

describe('two mods of a pack that swap the names of their files', () => {
  it('both keep the file that came for them', async () => {
    const named = (id: string, version: string, fileName: string) => ({
      ...moonlight(version),
      id,
      name: id,
      fileName,
    });
    await syncManifest(
      'p1',
      pack({ mods: [named('one', '1', 'a.jar'), named('two', '2', 'b.jar')] }),
    );
    await syncManifest(
      'p1',
      pack({ mods: [named('one', '3', 'b.jar'), named('two', '4', 'a.jar')] }),
    );

    const mods = path.join(root, 'game', 'mods');
    expect(await fs.readFile(path.join(mods, 'b.jar'), 'utf-8')).toBe('build 3');
    expect(await fs.readFile(path.join(mods, 'a.jar'), 'utf-8')).toBe('build 4');
  });
});
