// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ModrinthVersion } from '../src/core/mods/modrinth-api';

/**
 * A shader loader that arrives without what it needs.
 *
 * Iris does not start without Sodium. A profile that is given the one and not
 * the other does not start at all, which is worse than a shader that does
 * nothing, and the player has just been told that nothing was installed.
 */

let root: string;
/** The builds Modrinth has, by their id. */
const builds = new Map<string, ModrinthVersion>();
/** Files that do not arrive: Modrinth answers with an error, or the connection is gone. */
const lost = new Set<string>();

vi.mock('../src/main/window', () => ({ getMainWindow: () => null }));
vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/core/config/settings-manager', () => ({ getSettings: async () => ({}) }));
vi.mock('../src/core/mods/content-manager', () => ({ syncContentFromManifest: async () => {} }));
vi.mock('../src/core/profiles/profile-manager', () => ({
  getProfile: async () => ({ id: 'p1', minecraftVersion: '1.21.4', modLoader: 'fabric' }),
}));
vi.mock('../src/core/config/paths', () => ({
  paths: {
    profileModsDir: () => path.join(root, 'mods'),
    profileLockFile: () => path.join(root, 'installed.lock'),
  },
}));
vi.mock('../src/core/net/download', () => ({
  downloadToFile: async (url: string, dest: string) => {
    if (lost.has(path.basename(url))) throw new Error('Download failed (503): cdn.modrinth.com');
    await fs.writeFile(dest, `the bytes of ${url}`);
  },
}));
vi.mock('../src/core/mods/modrinth-api', async (original) => ({
  ...(await original<typeof import('../src/core/mods/modrinth-api')>()),
  getVersion: async (id: string) => builds.get(id),
  // Newest first, and those for one version of the game where one is named.
  getModVersions: async (project: string, game?: string) =>
    [...builds.values()]
      .filter((one) => one.project_id === project && (!game || one.game_versions.includes(game)))
      .reverse(),
  getProjectTitle: async (project: string) => project,
}));

const { getShaderLoaderState, installShaderLoader } =
  await import('../src/core/mods/shader-loader');
const { toggleModEnabled } = await import('../src/core/mods/mod-sync');

/** A build Modrinth has of a project, and the projects it does not start without. */
function publish(
  project: string,
  version: string,
  needs: string[] = [],
  games = ['1.21.4'],
): string {
  const filename = `${project}-${version}.jar`;
  builds.set(`${project}-${version}`, {
    id: `${project}-${version}`,
    project_id: project,
    name: `${project} ${version}`,
    version_number: version,
    game_versions: games,
    loaders: ['fabric'],
    files: [
      {
        hashes: { sha1: '', sha512: '' },
        url: `https://cdn.modrinth.com/${filename}`,
        filename,
        primary: true,
        size: 1,
      },
    ],
    dependencies: needs.map((needed) => ({
      project_id: needed,
      version_id: null,
      dependency_type: 'required',
    })),
  });
  return filename;
}

const jars = async () => (await fs.readdir(path.join(root, 'mods'))).sort();

/** Iris and Sodium, by the ids Modrinth knows them by. */
const IRIS = 'YL57xq9U';
const SODIUM = 'AANobbMI';

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-shader-loader-'));
  await fs.mkdir(path.join(root, 'mods'));
  builds.clear();
  lost.clear();
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('installing a shader loader', () => {
  it('leaves no shader loader behind without what it needs, and offers it again', async () => {
    publish(IRIS, '1.8.8', [SODIUM]);
    lost.add(publish(SODIUM, '0.6.13'));

    await expect(installShaderLoader('p1', IRIS, '1.21.4', 'fabric')).rejects.toThrow(/503/);

    expect(await jars()).toEqual([]);
    expect(await getShaderLoaderState('p1', '1.21.4', 'fabric')).toMatchObject({
      status: 'choose',
      options: [{ id: IRIS }],
    });
  });

  it('puts the shader loader in together with what it needs', async () => {
    const files = [publish(IRIS, '1.8.8', [SODIUM]), publish(SODIUM, '0.6.13')];

    const result = await installShaderLoader('p1', IRIS, '1.21.4', 'fabric');

    expect(result).toEqual({ status: 'installed', name: 'Iris Shaders', dependencies: [SODIUM] });
    expect(await jars()).toEqual(files.sort());
  });
});

describe('a shader loader that is there and switched off', () => {
  it('is offered like one that is not there, and switched on when it is chosen', async () => {
    const files = [publish(IRIS, '1.8.8', [SODIUM]), publish(SODIUM, '0.6.13')];
    await installShaderLoader('p1', IRIS, '1.21.4', 'fabric');
    await toggleModEnabled('p1', IRIS, false);

    expect(await getShaderLoaderState('p1', '1.21.4', 'fabric')).toMatchObject({
      status: 'choose',
      options: [{ id: IRIS, dependencies: [] }],
    });

    const result = await installShaderLoader('p1', IRIS, '1.21.4', 'fabric');

    expect(result).toEqual({ status: 'installed', name: 'Iris Shaders', dependencies: [] });
    expect(await jars()).toEqual(files.sort());
    expect(await getShaderLoaderState('p1', '1.21.4', 'fabric')).toEqual({
      status: 'already-installed',
    });
  });

  it('makes room for the build that fits when it is for another version of the game', async () => {
    publish(IRIS, '1.7.0', [], ['1.20.1']);
    await installShaderLoader('p1', IRIS, '1.20.1', 'fabric');
    await toggleModEnabled('p1', IRIS, false);
    const files = [publish(IRIS, '1.8.8', [SODIUM]), publish(SODIUM, '0.6.13')];

    await installShaderLoader('p1', IRIS, '1.21.4', 'fabric');

    expect(await jars()).toEqual(files.sort());
  });
});
