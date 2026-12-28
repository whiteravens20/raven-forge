// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { InstalledMod } from '../src/shared/ipc-types';
import type { ModrinthVersion } from '../src/core/mods/modrinth-api';
import { ZipWriter } from './helpers/zip';

/**
 * A newer build of a listed mod, put into the mods folder by hand and then
 * added from there. Nothing has to be copied, and the older build still has to
 * go: two builds of one mod in the folder and the game does not start.
 */

let root: string;
/** What Modrinth knows, by the sha512 of the file. */
let knownFiles: Map<string, ModrinthVersion>;

vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/core/mods/modrinth-api', () => ({
  versionsByHash: async (hashes: string[]) =>
    new Map(
      hashes.flatMap((hash) => (knownFiles.has(hash) ? [[hash, knownFiles.get(hash)!]] : [])),
    ),
  getProjectTitle: async () => 'Sodium',
}));
vi.mock('../src/core/mods/mod-sync', () => ({ installRequiredDependencies: async () => [] }));

let addModFromFile: (typeof import('../src/core/mods/local-mod'))['addModFromFile'];

const modsDir = () => path.join(root, 'profiles', 'p1', '.minecraft', 'mods');
const lockFile = () => path.join(root, 'profiles', 'p1', 'installed.lock');

/** Sodium 0.6.0, put there by the search, under the name `fileName`. */
async function givenListed(fileName: string): Promise<void> {
  await fs.writeFile(path.join(modsDir(), fileName), 'the older build');
  const entry: InstalledMod = {
    id: 'AANobbMI',
    name: 'Sodium',
    version: '0.6.0',
    source: 'modrinth',
    fileName,
    enabled: true,
    fromManifest: false,
  };
  await fs.writeFile(lockFile(), JSON.stringify([entry]));
}

/** Sodium 0.6.5, dropped into the folder as `fileName`: where it lies, and its bytes. */
async function dropped(fileName: string): Promise<{ file: string; bytes: Buffer }> {
  const zip = new ZipWriter();
  zip.add('fabric.mod.json', '{"id":"sodium"}');
  const file = path.join(modsDir(), fileName);
  const bytes = zip.toBuffer();
  await fs.writeFile(file, bytes);
  knownFiles.set(crypto.createHash('sha512').update(bytes).digest('hex'), {
    id: 'sodium-065',
    project_id: 'AANobbMI',
    version_number: '0.6.5',
  } as ModrinthVersion);
  return { file, bytes };
}

const listed = async () =>
  (JSON.parse(await fs.readFile(lockFile(), 'utf-8')) as InstalledMod[]).map((mod) => [
    mod.version,
    mod.fileName,
  ]);

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-dropped-mod-'));
  process.env.RAVENFORGE_DATA_DIR = root;
  await fs.mkdir(modsDir(), { recursive: true });
  await fs.writeFile(
    path.join(root, 'profiles.json'),
    JSON.stringify([
      {
        id: 'p1',
        name: 'p1',
        minecraftVersion: '1.21.4',
        modLoader: 'fabric',
        allocatedRamMb: 4096,
        createdAt: '2026-10-06T00:00:00.000Z',
        updatedAt: '2026-10-06T00:00:00.000Z',
      },
    ]),
  );
  knownFiles = new Map();
  vi.resetModules();
  const { reloadDataRoot } = await import('../src/core/config/data-root');
  reloadDataRoot();
  ({ addModFromFile } = await import('../src/core/mods/local-mod'));
});

afterEach(async () => {
  delete process.env.RAVENFORGE_DATA_DIR;
  await fs.rm(root, { recursive: true, force: true });
});

describe('a jar dropped into the mods folder and added from there', () => {
  it('takes the place of another build of the same mod when it lies in the folder already', async () => {
    await givenListed('sodium-0.6.0.jar');
    const { file, bytes } = await dropped('sodium-0.6.5.jar');

    await addModFromFile('p1', file);

    expect(await listed()).toEqual([['0.6.5', 'sodium-0.6.5.jar']]);
    expect(await fs.readdir(modsDir())).toEqual(['sodium-0.6.5.jar']);
    expect(await fs.readFile(file)).toEqual(bytes);
  });

  it('is kept when it lies under the name of the build it stands in for', async () => {
    await givenListed('sodium.jar');
    const { file, bytes } = await dropped('sodium.jar');

    await addModFromFile('p1', file);

    expect(await listed()).toEqual([['0.6.5', 'sodium.jar']]);
    expect(await fs.readFile(file)).toEqual(bytes);
  });
});
