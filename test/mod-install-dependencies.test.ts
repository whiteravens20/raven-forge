// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ModrinthVersion } from '../src/core/mods/modrinth-api';

/**
 * A mod from the search whose library does not arrive.
 *
 * The mod on its own installs without a complaint and then keeps the game from
 * starting, while the player reads that it could not be installed.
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
  getModVersions: async (project: string) =>
    [...builds.values()].filter((one) => one.project_id === project),
  getProjectTitle: async (project: string) => project,
}));

const { installModFromSearch, getInstalledMods, toggleModEnabled } =
  await import('../src/core/mods/mod-sync');

/** A build Modrinth has of a project, and the projects it does not start without. */
function publish(project: string, version: string, needs: string[] = []): string {
  const filename = `${project}-${version}.jar`;
  builds.set(`${project}-${version}`, {
    id: `${project}-${version}`,
    project_id: project,
    name: `${project} ${version}`,
    version_number: version,
    game_versions: ['1.21.4'],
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

/** What the search shows of a project. */
const hit = (project: string) => ({
  id: project,
  slug: project,
  name: project,
  description: '',
  author: '',
  downloads: 0,
  versions: ['1.21.4'],
  categories: ['fabric'],
});

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-search-needs-'));
  await fs.mkdir(path.join(root, 'mods'));
  builds.clear();
  lost.clear();
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('installing a mod that needs a library', () => {
  it('leaves no mod behind without what it needs', async () => {
    publish('machines', '2.0', ['machines-lib']);
    lost.add(publish('machines-lib', '1.0'));

    await expect(installModFromSearch('p1', hit('machines'))).rejects.toThrow(/503/);

    expect(await jars()).toEqual([]);
    expect(await getInstalledMods('p1')).toEqual([]);
  });

  it('puts the mod in together with what it needs', async () => {
    const files = [publish('machines', '2.0', ['machines-lib']), publish('machines-lib', '1.0')];

    const result = await installModFromSearch('p1', hit('machines'));

    expect(result).toEqual({ dependencies: ['machines-lib'] });
    expect(await jars()).toEqual(files.sort());
  });
});

describe('installing a mod whose library is there and switched off', () => {
  it('switches the library on, as the build it is', async () => {
    const library = publish('machines-lib', '1.0');
    await installModFromSearch('p1', hit('machines-lib'));
    await toggleModEnabled('p1', 'machines-lib', false);
    // A newer one is out by now, and nobody asked for it.
    builds.delete('machines-lib-1.0');
    publish('machines-lib', '1.1');
    const mod = publish('machines', '2.0', ['machines-lib']);

    const result = await installModFromSearch('p1', hit('machines'));

    expect(result.dependencies).toEqual(['machines-lib']);
    expect(await jars()).toEqual([mod, library].sort());
  });
});
