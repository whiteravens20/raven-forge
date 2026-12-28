// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { PackInstall } from '../src/shared/ipc-types';
import { ZipWriter } from './helpers/zip';

/**
 * What the index of a pack names comes from the index, or not at all.
 *
 * The real archive, reader, profile, sync and list; what stands in is Modrinth
 * and the network, on which the file of the index is not to be had.
 */

vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));
vi.mock('../src/main/window', () => ({ getMainWindow: () => null }));
vi.mock('../src/core/mods/modrinth-api', () => ({
  versionsByHash: async () => new Map(),
  getModVersions: async () => [],
  getVersion: async () => undefined,
  primaryFile: (version: { files: unknown[] }) => version.files[0],
}));
vi.mock('../src/core/config/settings-manager', () => ({
  getSettings: async () => ({ trustedPublicKeys: [], downloadConcurrency: 1 }),
}));
// As the real one: a download that fails leaves whatever was there as it was.
vi.mock('../src/core/net/download', () => ({
  downloadToFile: async (url: string) => {
    throw new Error(`Download failed: 404 Not Found for ${url}`);
  },
}));

let root: string;
let installer: typeof import('../src/core/packs/pack-installer');

async function packFile(files: unknown[], overrides: Record<string, string>): Promise<string> {
  const zip = new ZipWriter();
  zip.add(
    'modrinth.index.json',
    JSON.stringify({
      formatVersion: 1,
      game: 'minecraft',
      versionId: '1.0.0',
      name: 'Handed Over',
      files,
      dependencies: { minecraft: '1.21.4', 'fabric-loader': '0.16.9' },
    }),
  );
  for (const [entry, body] of Object.entries(overrides)) zip.add(entry, body);
  const file = path.join(root, 'handed-over.mrpack');
  await fs.writeFile(file, zip.toBuffer());
  return file;
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-carried-jar-'));
  process.env.RAVENFORGE_DATA_DIR = root;
  await fs.mkdir(path.join(root, 'cache'), { recursive: true });
  vi.resetModules();
  const { reloadDataRoot } = await import('../src/core/config/data-root');
  reloadDataRoot();
  installer = await import('../src/core/packs/pack-installer');
});

afterEach(async () => {
  delete process.env.RAVENFORGE_DATA_DIR;
  await fs.rm(root, { recursive: true, force: true });
});

describe('a file that the index and the overrides both name', () => {
  it('is not in the profile when the file of the index does not arrive', async () => {
    const file = await packFile(
      [
        {
          path: 'mods/sodium.jar',
          hashes: { sha1: 'a'.repeat(40), sha512: 'b'.repeat(128) },
          env: { client: 'required', server: 'required' },
          downloads: ['https://cdn.modrinth.com/data/AANobbMI/versions/BBBB/sodium.jar'],
        },
      ],
      {
        'overrides/mods/sodium.jar': 'another file',
        'overrides/config/sodium.toml': 'x = 1',
      },
    );

    const result = await installer.importHandedOverMrpack(file);

    const { profile, failure } = result as PackInstall;
    expect(failure).toMatch(/404/);
    const gameDir = path.join(root, 'profiles', profile.id, '.minecraft');
    expect(await fs.readdir(path.join(gameDir, 'mods'))).toEqual([]);
    // What the pack alone carries is there as before.
    expect(await fs.readFile(path.join(gameDir, 'config', 'sodium.toml'), 'utf-8')).toBe('x = 1');
  });
});
