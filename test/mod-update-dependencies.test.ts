// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ModrinthVersion } from '../src/core/mods/modrinth-api';
import type { InstalledMod } from '../src/shared/ipc-types';

/**
 * An update that needs something the old build did not.
 *
 * Projects split a library off, and the new build does not start without it. A
 * profile that is given the build and not the library worked before the update
 * and does not after it.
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

const { updateMods } = await import('../src/core/mods/mod-updates');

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

/** A mod the profile has, with an update the last check found for it. */
async function installedWithUpdate(project: string, from: string, to: string): Promise<string> {
  const fileName = `${project}-${from}.jar`;
  const mod: InstalledMod = {
    id: project,
    name: project,
    version: from,
    source: 'modrinth',
    fileName,
    enabled: true,
    fromManifest: false,
    updateAvailable: { versionId: `${project}-${to}`, versionNumber: to, projectId: project },
  };
  await fs.writeFile(path.join(root, 'mods', fileName), 'the build that works');
  await fs.writeFile(path.join(root, 'installed.lock'), JSON.stringify([mod]));
  return fileName;
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-update-needs-'));
  await fs.mkdir(path.join(root, 'mods'));
  builds.clear();
  lost.clear();
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('an update that needs a library of its own', () => {
  it('leaves the build that was there when what the new one needs does not arrive', async () => {
    const before = await installedWithUpdate('machines', '1.0', '2.0');
    publish('machines', '2.0', ['machines-lib']);
    lost.add(publish('machines-lib', '1.0'));

    const result = await updateMods('p1', ['machines']);

    expect(result.updated).toEqual([]);
    expect(result.failed.map((one) => one.name)).toEqual(['machines']);
    expect(await jars()).toEqual([before]);
  });

  it('puts the new build in together with what it needs', async () => {
    await installedWithUpdate('machines', '1.0', '2.0');
    const files = [publish('machines', '2.0', ['machines-lib']), publish('machines-lib', '1.0')];

    const result = await updateMods('p1', ['machines']);

    expect(result).toEqual({ updated: ['machines'], failed: [] });
    expect(await jars()).toEqual(files.sort());
  });
});
