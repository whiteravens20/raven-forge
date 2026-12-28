// Copyright (C) 2026 White Ravens. AGPL-3.0-only with an additional term; see LICENSE and NOTICE.

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { InstalledMod } from '../src/shared/ipc-types';
import { REFUSED, madeUnreadable } from './helpers/unreadable';

/**
 * A list of installed mods that is there and cannot be read just now.
 *
 * An antivirus has it open, or it belongs to another account. Taken for an
 * empty list it was written back with nothing but the one change in it, and
 * every other mod of the profile was in the folder and in no list.
 */

let root: string;

vi.mock('../src/core/config/paths', () => ({
  paths: { profileLockFile: (id: string) => path.join(root, `${id}.lock`) },
}));
vi.mock('../src/main/logger', () => ({
  log: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
}));

const { mutateLockFile, readLockFile } = await import('../src/core/mods/lock-file');

/** Root ignores the mode bits, so the unreadable file cannot be staged. */
const asRoot = typeof process.getuid === 'function' && process.getuid() === 0;

const mod = (id: string): InstalledMod => ({
  id,
  name: id,
  version: '1',
  source: 'modrinth',
  fileName: `${id}.jar`,
  enabled: true,
  fromManifest: false,
});

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'rf-held-list-'));
});

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true });
});

describe.skipIf(asRoot)('a list that cannot be read', () => {
  it('refuses the change and leaves the list as it was when it cannot be read', async () => {
    const file = path.join(root, 'p1.lock');
    await fs.writeFile(file, JSON.stringify([mod('sodium'), mod('lithium')]));
    const readableAgain = await madeUnreadable(file);

    try {
      await expect(mutateLockFile('p1', (mods) => mods.push(mod('iris')))).rejects.toThrow(REFUSED);
    } finally {
      await readableAgain();
    }

    expect((await readLockFile('p1')).map((one) => one.id)).toEqual(['sodium', 'lithium']);
  });
});
