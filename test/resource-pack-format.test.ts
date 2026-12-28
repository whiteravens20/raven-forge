// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ModrinthVersion } from '../src/core/mods/modrinth-api';
import { ZipWriter } from './helpers/zip';

/**
 * Resource packs that were made for another version of the game.
 *
 * The game takes such a pack off `resourcePacks` at every start unless
 * `incompatibleResourcePacks` names it too, and leaves a pack that fits out when it
 * is named there. Both were read in its own code, for 1.20.1 and for 26.4.1. So the
 * two lines have to be right together, and for every way a pack can say what it is
 * for.
 */

let root: string;
const gameDir = () => path.join(root, 'game');

vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/core/profiles/profile-manager', () => ({
  getProfile: async () => ({ id: 'p1', minecraftVersion: '1.21.4' }),
}));
vi.mock('../src/core/config/paths', () => ({
  paths: {
    get cacheDir() {
      return path.join(root, 'cache');
    },
    profileDir: () => root,
    profileGameDir: () => gameDir(),
    profileResourcePacksDir: () => path.join(gameDir(), 'resourcepacks'),
  },
}));
/** The archives that Modrinth serves, by the name of the pack. */
const served = new Map<string, Buffer>();
vi.mock('../src/core/net/download', () => ({
  downloadToFile: async (url: string, dest: string) => fs.writeFile(dest, served.get(url)!),
}));
vi.mock('../src/core/mods/modrinth-api', () => ({
  getModVersions: async (id: string): Promise<Partial<ModrinthVersion>[]> => [
    { id: `${id}-1`, version_number: '1' },
  ],
  getProjectTitle: async (id: string) => id,
  primaryFile: (version: { id: string }) => {
    const name = version.id.replace(/-1$/, '');
    return { url: name, filename: `${name}.zip`, hashes: {} };
  },
}));

const { installContent, noteIncompatibleResourcePacks } =
  await import('../src/core/mods/content-manager');

/** The game's jar, as far as it says which format it takes. */
async function gameTakes(packVersion: unknown): Promise<void> {
  const jar = path.join(root, 'cache', 'versions', '1.21.4', '1.21.4.jar');
  await fs.mkdir(path.dirname(jar), { recursive: true });
  const zip = new ZipWriter();
  zip.add('version.json', JSON.stringify({ id: '1.21.4', pack_version: packVersion }));
  await fs.writeFile(jar, zip.toBuffer());
}

async function install(name: string, pack: Record<string, unknown> | string): Promise<void> {
  const zip = new ZipWriter();
  const meta = typeof pack === 'string' ? pack : JSON.stringify({ pack });
  zip.add('pack.mcmeta', meta);
  served.set(name, zip.toBuffer());
  await installContent('resourcepacks', 'p1', name);
}

/** Both lists as the game would read them; null for a line that is not there. */
async function options(): Promise<{ selected: string[] | null; incompatible: string[] | null }> {
  const lines = (await fs.readFile(path.join(gameDir(), 'options.txt'), 'utf-8')).split('\n');
  const list = (key: string) => {
    const line = lines.find((one) => one.startsWith(`${key}:`));
    return line ? (JSON.parse(line.slice(key.length + 1)) as string[]) : null;
  };
  return { selected: list('resourcePacks'), incompatible: list('incompatibleResourcePacks') };
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-pack-format-'));
  await fs.mkdir(gameDir(), { recursive: true });
  served.clear();
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('a resource pack made for another version', () => {
  it('is named in both lists, and one that fits in the first alone', async () => {
    await gameTakes({ resource: 46, data: 61 });
    await install('fits', { pack_format: 46 });
    await install('older', { pack_format: 34 });

    expect(await options()).toEqual({
      selected: ['vanilla', 'file/older.zip', 'file/fits.zip'],
      incompatible: ['file/older.zip'],
    });
  });

  // What the game takes, what the pack says, and whether the two fit.
  it.each<[string, unknown, Record<string, unknown>, boolean]>([
    ['a list of two', { resource: 46 }, { pack_format: 15, supported_formats: [15, 46] }, true],
    [
      'a range by its ends',
      { resource: 46 },
      { pack_format: 15, supported_formats: { min_inclusive: 18, max_inclusive: 34 } },
      false,
    ],
    ['one number', { resource: 46 }, { pack_format: 15, supported_formats: 46 }, true],
    // 1.20.1 and before read `pack_format` and nothing else.
    [
      'a range nobody reads yet',
      { resource: 15 },
      { pack_format: 34, supported_formats: [15, 34] },
      false,
    ],
    ['a plain number, as 1.16 has it', 6, { pack_format: 6 }, true],
    [
      'ends with minors',
      { resource_major: 69, resource_minor: 0 },
      { min_format: [65, 1], max_format: 69 },
      true,
    ],
    [
      'an end before the minor of the game',
      { resource_major: 69, resource_minor: 2 },
      { min_format: 65, max_format: [69, 1] },
      false,
    ],
    [
      'the older form to a newer game',
      { resource_major: 69, resource_minor: 0 },
      { pack_format: 46, supported_formats: [34, 63] },
      false,
    ],
  ])('is told by %s', async (_how, game, pack, fits) => {
    await gameTakes(game);
    await install('pack', pack);

    const { selected, incompatible } = await options();
    expect(selected).toEqual(['vanilla', 'file/pack.zip']);
    expect(incompatible ?? []).toEqual(fits ? [] : ['file/pack.zip']);
  });

  it('is left to the game when nobody can tell', async () => {
    // Neither the jar, before the first start, nor a pack whose file says nothing.
    await install('older', { pack_format: 34 });
    expect((await options()).incompatible).toBeNull();

    await gameTakes({ resource: 46 });
    await install('broken', '{ not json');
    expect((await options()).incompatible).toEqual(['file/older.zip']);
  });
});

describe('the launch', () => {
  it('names what could not be told when the pack was added, and moves nothing', async () => {
    await install('older', { pack_format: 34 });
    await install('switched-off', { pack_format: 34 });
    // The player has switched one of them off in the game since, and the game has
    // its own opinion on a pack they dropped in by hand.
    await fs.writeFile(path.join(gameDir(), 'resourcepacks', 'by-hand.zip'), 'theirs');
    await fs.writeFile(
      path.join(gameDir(), 'options.txt'),
      'fov:0.5\nresourcePacks:["vanilla","file/by-hand.zip","file/older.zip"]\n' +
        'incompatibleResourcePacks:["file/by-hand.zip"]\n',
    );
    await gameTakes({ resource: 46 });

    await noteIncompatibleResourcePacks('p1');

    expect(await options()).toEqual({
      selected: ['vanilla', 'file/by-hand.zip', 'file/older.zip'],
      incompatible: ['file/by-hand.zip', 'file/older.zip'],
    });
  });

  it('writes no options for a profile without resource packs', async () => {
    await gameTakes({ resource: 46 });
    await noteIncompatibleResourcePacks('p1');
    await expect(fs.readdir(gameDir())).resolves.toEqual([]);
  });
});
