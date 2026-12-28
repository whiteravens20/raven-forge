// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { ResourcePackEntry } from '../src/shared/manifest-schema';
import type { InstalledMod } from '../src/shared/ipc-types';

/**
 * The order of the resource packs, across syncs.
 *
 * The top of the list wins, and the player moves packs up and down it. A
 * profile that follows a pack is synced before every launch, so an order that
 * a sync does not keep is one the game never sees twice.
 */

let root: string;

vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/core/profiles/profile-manager', () => ({ getProfile: async () => null }));
vi.mock('../src/core/config/paths', () => ({
  paths: {
    profileDir: () => root,
    profileGameDir: () => root,
    profileResourcePacksDir: () => path.join(root, 'resourcepacks'),
  },
}));
vi.mock('../src/core/net/download', () => ({
  downloadToFile: async (url: string, dest: string) => fs.writeFile(dest, path.basename(url)),
}));

const { listContent, reorderResourcePacks, syncContentFromManifest } =
  await import('../src/core/mods/content-manager');

/** A resource pack the profile's pack ships. */
function shipped(id: string): ResourcePackEntry {
  const fileName = `${id}.zip`;
  const sha256 = crypto.createHash('sha256').update(fileName).digest('hex');
  const url = `https://example.test/${fileName}`;
  return { id, name: id, source: 'url', url, fileName, sha256 };
}

const sync = (...ids: string[]) =>
  syncContentFromManifest('resourcepacks', 'p1', ids.map(shipped), '1.21.4');
const order = async () => (await listContent('resourcepacks', 'p1')).map((one) => one.id);

/** The packs the game loads, the one that wins first: its file has them the other way round. */
async function inTheGame(): Promise<string[]> {
  const options = await fs.readFile(path.join(root, 'options.txt'), 'utf-8');
  const line = options.split('\n').find((one) => one.startsWith('resourcePacks:'))!;
  const packs = JSON.parse(line.slice('resourcePacks:'.length)) as string[];
  return packs
    .filter((one) => one.startsWith('file/'))
    .map((one) => one.slice('file/'.length, -'.zip'.length))
    .reverse();
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-pack-order-'));
  await fs.mkdir(path.join(root, 'resourcepacks'));
  const mine: InstalledMod = {
    id: 'mine',
    name: 'mine',
    version: 'local',
    source: 'local',
    fileName: 'mine.zip',
    enabled: true,
    fromManifest: false,
  };
  await fs.writeFile(path.join(root, 'resourcepacks', 'mine.zip'), 'mine');
  await fs.writeFile(path.join(root, 'resourcepacks.lock'), JSON.stringify([mine]));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe('the order of the resource packs after a sync', () => {
  it('keeps the pack the player put on top, on top', async () => {
    await sync('server');
    await reorderResourcePacks('p1', ['mine', 'server']);
    expect(await inTheGame()).toEqual(['mine', 'server']);

    // Play: nothing about the pack has changed since.
    await sync('server');

    expect(await order()).toEqual(['mine', 'server']);
    expect(await inTheGame()).toEqual(['mine', 'server']);
  });
});

describe('what the pack brings anew', () => {
  it('comes in the order of the manifest when nothing of it is there yet', async () => {
    await sync('one', 'two', 'three');
    expect(await order()).toEqual(['one', 'two', 'three', 'mine']);
  });

  it('goes where its author has it among the others, whatever the player moved', async () => {
    await sync('one', 'three');
    await reorderResourcePacks('p1', ['mine', 'three', 'one']);

    await sync('one', 'two', 'three', 'four');

    // Right above the one that follows it, and below the one before it at the end.
    expect(await order()).toEqual(['mine', 'two', 'three', 'four', 'one']);
  });

  it('takes the place of a pack the player had under the same id', async () => {
    await sync('mine', 'server');
    expect(await order()).toEqual(['mine', 'server']);
  });
});
