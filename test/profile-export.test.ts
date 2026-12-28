// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * What a profile's file says of the pack the profile follows.
 *
 * The file is made to be handed on, in a forum reply or a Discord channel. A
 * private pack's address can hold what lets a player in, and the file has no
 * more need of that than the log or a crash report.
 */

let root: string;

vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));

type Manager = typeof import('../src/core/profiles/profile-manager');
let mgr: Manager;

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-export-'));
  process.env.RAVENFORGE_DATA_DIR = root;
  vi.resetModules();
  const { reloadDataRoot } = await import('../src/core/config/data-root');
  reloadDataRoot();
  mgr = await import('../src/core/profiles/profile-manager');
});

afterEach(async () => {
  delete process.env.RAVENFORGE_DATA_DIR;
  await fs.rm(root, { recursive: true, force: true });
});

/** The file of a profile that follows a pack at this address. */
async function exported(manifestUrl: string): Promise<string> {
  const profile = await mgr.createProfile({
    name: 'Ravens',
    minecraftVersion: '1.21.4',
    modLoader: 'fabric',
    allocatedRamMb: 4096,
    manifestUrl,
  });
  return mgr.exportProfile(profile.id);
}

describe('the file of a profile that follows a private pack', () => {
  it.each([
    ['token', 'https://packs.example/manifest.json?token=s3cr3t-pack-key', 's3cr3t-pack-key'],
    ['password', 'https://raven:hunter22@packs.example/manifest.json', 'hunter22'],
  ])('names the pack without what lets a player in: a %s', async (_, address, secret) => {
    expect(await exported(address)).not.toContain(secret);
  });

  it('can still be read as a profile, and says that the address was left out', async () => {
    const file = await exported('https://packs.example/manifest.json?token=s3cr3t-pack-key');

    const read = mgr.readImportedProfile(file);

    expect(read.data).toMatchObject({ name: 'Ravens', minecraftVersion: '1.21.4' });
    expect(read.dropped).toEqual(['manifestUrl']);
  });
});
